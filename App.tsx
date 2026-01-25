
import React, { useState, useRef, useEffect, useMemo } from 'react';
import { 
  Plus, Trash2, Users, BookOpen, CheckCircle, Upload, Brain, LayoutDashboard, PenTool, Sparkles, 
  ArrowLeft, Save, X, FileCheck, FolderOpen, RotateCcw, HardDriveDownload, HardDriveUpload,
  Info, ListPlus, UserPlus, Files, Image as ImageIcon, FileText, AlertCircle, CopyPlus,
  Edit2, Check, Target, Download, FileSpreadsheet, MessageSquareText, ChevronRight,
  BarChart3, Database, Activity, ClipboardCheck, Eye, FileJson, RotateCw, ChevronLeft,
  ChevronRight as ChevronRightIcon, ArrowUp, ArrowDown, MoveHorizontal, ZapOff
} from 'lucide-react';
import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import { Button } from './components/Button';
import { Input } from './components/Input';
import { AppView, Question, QuestionType, Student, Submission, Exercise, GradingResult } from './types';
import { gradeExercise, parseExamContent, solveQuestion, refineCorrectAnswer, getIsFreeModelActive } from './services/geminiService';

// --- Gestion IndexedDB pour les gros volumes (100 Mo) ---

const DB_NAME = 'ProfAssistantDB';
const STORE_NAME = 'submissions';
const TOTAL_QUOTA_MB = 100;

const initDB = (): Promise<IDBDatabase> => {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'id' });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
};

const saveSubmissionsToDB = async (submissions: Submission[]) => {
  const db = await initDB();
  const tx = db.transaction(STORE_NAME, 'readwrite');
  const store = tx.objectStore(STORE_NAME);
  store.clear();
  submissions.forEach(s => store.add(s));
  return new Promise((resolve) => {
    tx.oncomplete = () => resolve(true);
  });
};

const loadSubmissionsFromDB = async (): Promise<Submission[]> => {
  const db = await initDB();
  const tx = db.transaction(STORE_NAME, 'readonly');
  const store = tx.objectStore(STORE_NAME);
  const request = store.getAll();
  return new Promise((resolve) => {
    request.onsuccess = () => resolve(request.result || []);
  });
};

// --- Utils ---

const getStorageUsage = async (submissions: Submission[]) => {
  let totalBytes = 0;
  submissions.forEach(s => {
    s.imageUrls.forEach(url => totalBytes += url.length * 2);
  });
  const limit = TOTAL_QUOTA_MB * 1024 * 1024;
  return {
    percentage: Math.min(100, (totalBytes / limit) * 100),
    usedMB: (totalBytes / (1024 * 1024)).toFixed(2)
  };
};

const getApiUsageCount = () => {
  try {
    const log: number[] = JSON.parse(localStorage.getItem('api_usage_log') || '[]');
    const options: Intl.DateTimeFormatOptions = { timeZone: 'America/Los_Angeles', year: 'numeric', month: 'numeric', day: 'numeric' };
    const currentPacificDay = new Date().toLocaleDateString('en-US', options);
    return log.filter(timestamp => new Date(timestamp).toLocaleDateString('en-US', options) === currentPacificDay).length;
  } catch (e) { return 0; }
};

const compressImage = async (base64Str: string, maxWidth = 1200, quality = 0.7): Promise<string> => {
  return new Promise((resolve) => {
    const img = new Image();
    img.src = base64Str;
    img.onload = () => {
      const canvas = document.createElement('canvas');
      let width = img.width, height = img.height;
      if (width > maxWidth) { height = (height * maxWidth) / width; width = maxWidth; }
      canvas.width = width; canvas.height = height;
      const ctx = canvas.getContext('2d');
      ctx?.drawImage(img, 0, 0, width, height);
      resolve(canvas.toDataURL('image/jpeg', quality));
    };
  });
};

const safeSave = (key: string, value: string) => {
  try { localStorage.setItem(key, value); } catch (e) { console.error("Erreur localStorage:", e); }
};

const downloadFile = (content: string, filename: string, contentType: string) => {
  const blob = new Blob([content], { type: contentType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url; link.setAttribute('download', filename);
  document.body.appendChild(link); link.click(); document.body.removeChild(link);
};

// --- Main App Component ---

const App: React.FC = () => {
  const [hasEntered, setHasEntered] = useState(false);
  const [currentView, setCurrentView] = useState<AppView>(AppView.DASHBOARD);
  const fileImportRef = useRef<HTMLInputElement>(null);
  const [storageStatus, setStorageStatus] = useState({ percentage: 0, usedMB: "0" });
  const [apiUsageCount, setApiUsageCount] = useState(getApiUsageCount());
  const [isFreeModeActive, setIsFreeModeActive] = useState(getIsFreeModelActive());

  // Projets et Données
  const [projectName, setProjectName] = useState(() => localStorage.getItem('exam_grader_project_name') || '');
  const [exercises, setExercises] = useState<Exercise[]>(() => {
    const saved = localStorage.getItem('exercises');
    return saved ? JSON.parse(saved).map((e: any) => ({ ...e, createdAt: new Date(e.createdAt) })) : [];
  });
  const [students, setStudents] = useState<Student[]>(() => {
    const saved = localStorage.getItem('students');
    return saved ? JSON.parse(saved) : [];
  });
  const [submissions, setSubmissions] = useState<Submission[]>([]);

  // États de l'Editeur d'Examen
  const [editorMode, setEditorMode] = useState<'list' | 'create'>('list');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [exerciseTitle, setExerciseTitle] = useState('');
  const [stagedQuestions, setStagedQuestions] = useState<Question[]>([]);
  const [bulkText, setBulkText] = useState('');
  const [isParsing, setIsParsing] = useState(false);
  const [selectedExtractionType, setSelectedExtractionType] = useState<QuestionType>(QuestionType.MULTIPLE_CHOICE);

  // Chargement asynchrone depuis IndexedDB au démarrage
  useEffect(() => {
    loadSubmissionsFromDB().then(setSubmissions);
  }, []);

  // Persistance Automatique
  useEffect(() => { safeSave('exam_grader_project_name', projectName); }, [projectName]);
  useEffect(() => { safeSave('exercises', JSON.stringify(exercises)); }, [exercises]);
  useEffect(() => { safeSave('students', JSON.stringify(students)); }, [students]);
  
  useEffect(() => {
    if (submissions.length > 0 || localStorage.getItem('has_submissions')) {
      saveSubmissionsToDB(submissions);
      localStorage.setItem('has_submissions', 'true');
      getStorageUsage(submissions).then(setStorageStatus);
    }
  }, [submissions]);

  useEffect(() => {
    const handleApiUpdate = () => setApiUsageCount(getApiUsageCount());
    const handleFallback = () => setIsFreeModeActive(true);
    window.addEventListener('api_call_recorded', handleApiUpdate);
    window.addEventListener('gemini_fallback_active', handleFallback);
    return () => {
      window.removeEventListener('api_call_recorded', handleApiUpdate);
      window.removeEventListener('gemini_fallback_active', handleFallback);
    };
  }, []);

  const resetProject = () => {
    if (confirm("Confirmer la suppression totale ?")) {
      setExercises([]); setStudents([]); setSubmissions([]); setProjectName('');
      localStorage.clear(); sessionStorage.clear(); 
      indexedDB.deleteDatabase(DB_NAME);
      window.location.reload();
    }
  };

  const exportProject = () => {
    const data = { version: "5.0", projectName, exercises, students, submissions };
    downloadFile(JSON.stringify(data, null, 2), `${projectName.replace(/\s+/g, '_')}_backup.json`, 'application/json');
  };

  const exportGlobalGradesCSV = () => {
    if (students.length === 0) return;
    const headers = ["Nom", ...exercises.map(ex => ex.title), "Total"];
    const rows = students.map(student => {
      let rowTotal = 0, rowMax = 0;
      const exScores = exercises.map(ex => {
        const sub = submissions.find(s => s.studentId === student.id && s.exerciseId === ex.id && s.status === 'graded');
        if (sub) {
          const score = (Object.values(sub.results) as GradingResult[]).reduce((a, r) => a + (r.score || 0), 0);
          const max = ex.questions.reduce((a, q) => a + q.maxPoints, 0);
          rowTotal += score; rowMax += max;
          return `${score}/${max}`;
        }
        return "-";
      });
      return [student.name, ...exScores, `${rowTotal.toFixed(1)} / ${rowMax.toFixed(1)}` ];
    });
    downloadFile(["\ufeff" + headers.join(","), ...rows.map(r => r.map(c => `"${c}"`).join(","))].join("\n"), `recapitulatif_global.csv`, 'text/csv;charset=utf-8;');
  };

  const importProject = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]; if (!file) return;
    const reader = new FileReader();
    reader.onload = (event) => {
      try {
        const data = JSON.parse(event.target?.result as string);
        setProjectName(data.projectName || 'Importé');
        setExercises(data.exercises.map((ex: any) => ({ ...ex, createdAt: new Date(ex.createdAt) })));
        setStudents(data.students || []); setSubmissions(data.submissions || []);
        setHasEntered(true);
      } catch (err) { alert("Format JSON invalide."); }
    };
    reader.readAsText(file); e.target.value = '';
  };

  const handleEditExercise = (ex: Exercise) => {
    setEditingId(ex.id);
    setExerciseTitle(ex.title);
    setStagedQuestions(JSON.parse(JSON.stringify(ex.questions)));
    setEditorMode('create');
    setCurrentView(AppView.EXAM_EDITOR);
  };

  if (!hasEntered || !projectName) {
    return (
      <div className="fixed inset-0 bg-slate-950 flex items-center justify-center p-4 z-50">
        <div className="bg-white p-12 rounded-[3rem] shadow-2xl max-w-md w-full text-center relative overflow-hidden">
          <div className="absolute top-0 left-0 w-full h-2 bg-gradient-to-r from-blue-600 to-indigo-600" />
          <div className="w-20 h-20 bg-blue-600 rounded-[2rem] flex items-center justify-center mx-auto mb-8 text-white shadow-xl transform rotate-3"><PenTool className="w-10 h-10" /></div>
          <h1 className="text-3xl font-black mb-2 text-slate-900 italic uppercase">ProfAssistant</h1>
          <p className="text-slate-500 font-medium mb-10 text-sm">Gestion pédagogique assistée par IA.</p>
          <div className="text-left mb-6">
            <label className="text-[10px] font-black uppercase text-slate-400 mb-2 block tracking-widest px-1">Titre de la Session</label>
            <Input placeholder="Ex: Math Juin 2024" value={projectName} onChange={e => setProjectName(e.target.value)} className="text-xl py-4 font-bold rounded-2xl border-slate-200" />
          </div>
          <div className="flex flex-col gap-4">
            <Button onClick={() => setHasEntered(true)} variant="gradient" className="w-full py-4 text-lg rounded-2xl font-black uppercase shadow-xl" disabled={!projectName.trim()}>C'est parti</Button>
            <div className="flex items-center gap-4 py-1">
              <div className="h-px flex-1 bg-slate-100"></div>
              <span className="text-[10px] font-black text-slate-300 uppercase">ou</span>
              <div className="h-px flex-1 bg-slate-100"></div>
            </div>
            <Button onClick={() => fileImportRef.current?.click()} variant="secondary" className="w-full py-4 rounded-2xl font-black uppercase border-slate-200 text-slate-600 transition-all"><FolderOpen className="w-5 h-5 mr-3 text-indigo-500" /> Charger un projet</Button>
          </div>
          <input type="file" ref={fileImportRef} className="hidden" accept=".json" onChange={importProject} />
        </div>
      </div>
    );
  }

  return (
    <div className="flex h-screen bg-slate-100 overflow-hidden font-sans">
      <aside className="w-72 bg-white border-r border-slate-200 flex flex-col shrink-0 shadow-lg z-30">
        <div className="p-8 flex items-center gap-3">
           <div className="w-10 h-10 bg-slate-950 rounded-xl flex items-center justify-center text-white shadow-lg"><FolderOpen className="w-5 h-5" /></div>
           <div className="overflow-hidden"><h1 className="text-xs font-black truncate text-slate-900 uppercase tracking-tighter">{projectName}</h1></div>
        </div>
        <nav className="flex-1 px-4 space-y-2">
            {[
                { v: AppView.DASHBOARD, i: LayoutDashboard, l: 'Dashboard' },
                { v: AppView.EXAM_EDITOR, i: BookOpen, l: 'Examens' },
                { v: AppView.STUDENTS, i: Users, l: 'Étudiants' },
                { v: AppView.GRADING, i: PenTool, l: 'Correction IA' }
            ].map(item => (
                <button key={item.v} onClick={() => { setCurrentView(item.v); if(item.v === AppView.EXAM_EDITOR) setEditorMode('list'); }} className={`w-full flex items-center gap-4 px-6 py-4 rounded-2xl transition-all text-[10px] font-black uppercase tracking-widest ${currentView === item.v ? 'bg-blue-600 text-white shadow-xl shadow-blue-500/20' : 'text-slate-500 hover:bg-slate-50'}`}>
                    <item.i className="w-4 h-4" /> <span>{item.l}</span>
                </button>
            ))}
        </nav>
        
        <div className="px-6 mb-4 space-y-3">
          {isFreeModeActive && (
            <div className="bg-orange-50 border border-orange-200 rounded-2xl p-4 animate-pulse">
              <div className="flex items-center gap-2 mb-1">
                <ZapOff className="w-4 h-4 text-orange-600" />
                <span className="text-[9px] font-black text-orange-700 uppercase">Mode de repli gratuit</span>
              </div>
              <p className="text-[8px] font-medium text-orange-600 leading-tight">Le quota Pro est épuisé. L'IA continue en mode Flash.</p>
            </div>
          )}
          <div className="bg-slate-50 rounded-2xl p-4 border border-slate-100">
             <div className="flex items-center justify-between mb-2">
                <span className="text-[8px] font-black text-slate-400 uppercase flex items-center gap-1"><Database className="w-3 h-3" /> Stockage</span>
                <span className="text-[8px] font-black text-slate-500">{storageStatus.usedMB} Mo / {TOTAL_QUOTA_MB} Mo</span>
             </div>
             <div className="w-full h-1.5 bg-slate-200 rounded-full overflow-hidden">
                <div className={`h-full transition-all duration-500 ${storageStatus.percentage > 90 ? 'bg-red-500' : 'bg-blue-500'}`} style={{ width: `${storageStatus.percentage}%` }} />
             </div>
          </div>
        </div>

        <div className="p-6 border-t border-slate-100 bg-slate-50/50 space-y-3">
            <button onClick={exportProject} className="w-full flex items-center gap-3 px-4 py-2 text-[10px] font-bold text-slate-600 hover:bg-white rounded-xl border border-transparent transition-colors"><HardDriveDownload className="w-4 h-4" /> Export Projet</button>
            <button onClick={() => fileImportRef.current?.click()} className="w-full flex items-center gap-3 px-4 py-2 text-[10px] font-bold text-slate-600 hover:bg-white rounded-xl border border-transparent transition-colors"><HardDriveUpload className="w-4 h-4" /> Import Autre</button>
            <button onClick={resetProject} className="w-full flex items-center gap-3 px-4 py-2 text-[10px] font-bold text-red-600 hover:bg-red-50 rounded-xl mt-4"><RotateCcw className="w-4 h-4" /> Nouvelle Session</button>
            <input type="file" ref={fileImportRef} className="hidden" accept=".json" onChange={importProject} />
        </div>
      </aside>

      <main className="flex-1 overflow-y-auto bg-slate-50 p-12">
          <div className="max-w-6xl mx-auto">
            {currentView === AppView.DASHBOARD && (
              <div className="space-y-8 animate-in fade-in">
                <h2 className="text-3xl font-extrabold text-slate-900 tracking-tight">Tableau de Bord</h2>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
                  <div className="bg-white p-8 rounded-[2.5rem] border border-slate-100 shadow-sm transition-all hover:shadow-md"><BookOpen className="text-blue-500 mb-4 w-10 h-10" /><h3 className="text-5xl font-black text-slate-800 tracking-tighter">{exercises.length}</h3><p className="text-xs font-black text-slate-400 uppercase mt-1">Sujets</p></div>
                  <div className="bg-white p-8 rounded-[2.5rem] border border-slate-100 shadow-sm transition-all hover:shadow-md"><Users className="text-indigo-500 mb-4 w-10 h-10" /><h3 className="text-5xl font-black text-slate-800 tracking-tighter">{students.length}</h3><p className="text-xs font-black text-slate-400 uppercase mt-1">Élèves</p></div>
                  <div className="bg-white p-8 rounded-[2.5rem] border border-slate-100 shadow-sm transition-all hover:shadow-md"><CheckCircle className="text-green-500 mb-4 w-10 h-10" /><h3 className="text-5xl font-black text-slate-800 tracking-tighter">{submissions.filter(s => s.status === 'graded').length}</h3><p className="text-xs font-black text-slate-400 uppercase mt-1">Corrigés</p></div>
                </div>
              </div>
            )}

            {currentView === AppView.EXAM_EDITOR && (
              <div className="animate-in fade-in">
                {editorMode === 'list' ? (
                  <div className="space-y-6">
                    <div className="flex justify-between items-center">
                      <h2 className="text-3xl font-extrabold text-slate-900 tracking-tight">Banque d'Examens</h2>
                      <Button onClick={() => { setEditorMode('create'); setEditingId(null); setExerciseTitle(''); setStagedQuestions([]); }} variant="gradient" className="gap-2 px-6"><Plus className="w-5 h-5" /> Nouveau</Button>
                    </div>
                    <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
                      {exercises.map(ex => (
                        <div key={ex.id} className="bg-white p-6 rounded-[2rem] border border-slate-200 shadow-sm group hover:border-blue-400 transition-all">
                           <div className="flex justify-between items-start mb-4">
                              <div className="w-12 h-12 bg-blue-50 rounded-2xl flex items-center justify-center text-blue-600"><FileCheck className="w-6 h-6" /></div>
                              <div className="flex gap-1"><button onClick={() => handleEditExercise(ex)} className="p-2 text-slate-300 hover:text-blue-500"><PenTool className="w-4 h-4" /></button><button onClick={() => setExercises(exercises.filter(e => e.id !== ex.id))} className="p-2 text-slate-300 hover:text-red-500"><Trash2 className="w-4 h-4" /></button></div>
                           </div>
                           <h3 className="font-bold text-slate-900 mb-4 line-clamp-2">{ex.title}</h3>
                           <p className="text-[10px] font-black text-slate-400 uppercase">{ex.questions.length} Questions</p>
                        </div>
                      ))}
                      {exercises.length === 0 && <div className="col-span-full py-24 text-center text-slate-400 italic">Aucun examen créé.</div>}
                    </div>
                  </div>
                ) : (
                  <div className="space-y-8 pb-20">
                     <div className="flex items-center gap-4">
                        <button onClick={() => setEditorMode('list')} className="p-3 bg-white rounded-2xl border border-slate-200"><ArrowLeft className="w-5 h-5 text-slate-600" /></button>
                        <h2 className="text-2xl font-bold text-slate-900">{editingId ? 'Modifier' : 'Nouveau'} Sujet</h2>
                     </div>
                     <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
                        <div className="lg:col-span-1 space-y-6">
                           <div className="bg-white p-6 rounded-3xl border border-slate-200 shadow-sm"><Input label="Titre de l'examen" value={exerciseTitle} onChange={e => setExerciseTitle(e.target.value)} /></div>
                           <div className="bg-slate-900 rounded-3xl p-6 text-white shadow-xl">
                              <div className="flex items-center gap-2 mb-4 text-xs font-black uppercase text-blue-400"><Sparkles className="w-4 h-4" /> Extraction IA</div>
                              <textarea className="w-full h-40 p-4 bg-slate-800 border-none rounded-2xl text-[11px] outline-none mb-4 resize-none" placeholder="Collez l'énoncé brut ici..." value={bulkText} onChange={e => setBulkText(e.target.value)} />
                              <Button variant="gradient" className="w-full text-xs" isLoading={isParsing} disabled={!bulkText.trim()} onClick={async () => {
                                setIsParsing(true); try { 
                                  const q = await parseExamContent(bulkText, selectedExtractionType, 2, 0.5); 
                                  setStagedQuestions([...stagedQuestions, ...q]); setBulkText(''); 
                                } catch (err: any) { alert("Erreur."); } finally { setIsParsing(false); }
                              }}>Analyser</Button>
                           </div>
                        </div>
                        <div className="lg:col-span-2 space-y-4">
                           {stagedQuestions.map((q, idx) => (
                             <div key={q.id} className="bg-white p-6 rounded-[2rem] border border-slate-200 shadow-sm relative group hover:border-blue-300 transition-all">
                                <button onClick={() => setStagedQuestions(stagedQuestions.filter(x => x.id !== q.id))} className="absolute top-4 right-4 text-slate-200 hover:text-red-500 p-2"><X className="w-4 h-4" /></button>
                                <div className="flex gap-4">
                                   <div className="w-10 h-10 bg-slate-50 rounded-xl flex items-center justify-center text-xs font-black text-slate-300 shrink-0">{idx+1}</div>
                                   <div className="flex-1 space-y-4">
                                      <textarea className="w-full bg-slate-50 border-none rounded-xl p-4 text-sm font-semibold outline-none" value={q.text} onChange={e => { const n = [...stagedQuestions]; n[idx].text = e.target.value; setStagedQuestions(n); }} />
                                      <div className="bg-slate-50 p-4 rounded-2xl flex items-center justify-between">
                                         <div className="flex items-center gap-3">
                                            <span className="text-[10px] font-black uppercase text-slate-400">Points :</span>
                                            <input type="number" className="w-12 bg-white border border-slate-200 rounded px-2 py-1 text-[10px] font-bold" value={q.maxPoints} onChange={e => { const n = [...stagedQuestions]; n[idx].maxPoints = parseFloat(e.target.value) || 0; setStagedQuestions(n); }} />
                                         </div>
                                         <Button variant="secondary" className="text-[9px] py-1 px-3" onClick={async () => { const a = await solveQuestion(q); const n = [...stagedQuestions]; n[idx].correctAnswer = a; setStagedQuestions(n); }}>Résoudre par IA</Button>
                                      </div>
                                      <textarea className="w-full bg-white border border-slate-200 rounded-xl p-3 text-xs outline-none" value={q.correctAnswer} onChange={e => { const n = [...stagedQuestions]; n[idx].correctAnswer = e.target.value; setStagedQuestions(n); }} placeholder="Corrigé type..." />
                                   </div>
                                </div>
                             </div>
                           ))}
                           <Button variant="secondary" className="w-full py-4 border-dashed border-2 rounded-[2rem]" onClick={() => setStagedQuestions([...stagedQuestions, { id: crypto.randomUUID(), number: `${stagedQuestions.length + 1}`, text: '', type: QuestionType.TEXT, maxPoints: 2, correctAnswer: '' }])}><Plus className="w-4 h-4 mr-2" /> Ajouter une question</Button>
                        </div>
                     </div>
                     <div className="fixed bottom-8 left-1/2 -translate-x-1/2 w-full max-w-sm px-4 z-40">
                        <Button variant="primary" className="w-full py-4 rounded-2xl font-black shadow-2xl" onClick={() => {
                          if (!exerciseTitle.trim()) return alert("Titre requis.");
                          if (editingId) { setExercises(exercises.map(ex => ex.id === editingId ? { ...ex, title: exerciseTitle, questions: [...stagedQuestions] } : ex)); } 
                          else { setExercises([...exercises, { id: crypto.randomUUID(), title: exerciseTitle, createdAt: new Date(), questions: [...stagedQuestions] }]); }
                          setEditorMode('list'); setEditingId(null);
                        }}><Save className="w-4 h-4 mr-2" /> Enregistrer le sujet</Button>
                     </div>
                  </div>
                )}
              </div>
            )}

            {currentView === AppView.STUDENTS && (
              <div className="space-y-8 animate-in fade-in pb-20">
                 <div className="flex justify-between items-center">
                   <h2 className="text-3xl font-extrabold text-slate-900 tracking-tight">Gestion des Étudiants</h2>
                   <div className="flex gap-2">
                      <Button variant="secondary" onClick={exportGlobalGradesCSV} className="gap-2"><FileSpreadsheet className="w-4 h-4" /> Export CSV Classe</Button>
                      <Button variant="primary" className="gap-2" onClick={() => {
                        const name = prompt("Nom de l'étudiant ?");
                        if(name) setStudents([...students, { id: crypto.randomUUID(), name }]);
                      }}><Plus className="w-4 h-4" /> Nouvel Étudiant</Button>
                   </div>
                 </div>

                 <div className="space-y-4">
                    {students.map(s => {
                      const validSubmissions = submissions.filter(sub => 
                        sub.studentId === s.id && sub.status === 'graded' && exercises.some(ex => ex.id === sub.exerciseId)
                      );
                      const totalScore = validSubmissions.reduce((acc, sub) => acc + (Object.values(sub.results) as GradingResult[]).reduce((subAcc, r) => subAcc + (r.score || 0), 0), 0);
                      const totalMax = validSubmissions.reduce((acc, sub) => {
                        const ex = exercises.find(e => e.id === sub.exerciseId);
                        return acc + (ex?.questions.reduce((qAcc, q) => qAcc + q.maxPoints, 0) || 0);
                      }, 0);

                      return (
                        <div key={s.id} className="bg-white p-6 rounded-[2rem] border border-slate-200 shadow-sm group hover:border-blue-200 transition-all">
                          <div className="flex justify-between items-center mb-6">
                            <div className="flex items-center gap-3"><div className="w-10 h-10 bg-slate-100 rounded-xl flex items-center justify-center text-slate-400 group-hover:text-blue-600 transition-colors"><Users className="w-5 h-5" /></div><span className="font-bold text-slate-800 text-lg">{s.name}</span></div>
                            <div className="flex items-center gap-6">
                              <div className="text-right"><span className="text-[10px] font-black text-slate-400 uppercase block">Total (Corrigés)</span><span className="text-xl font-black text-blue-600">{totalScore.toFixed(1)} <span className="text-sm font-normal text-slate-300">/ {totalMax.toFixed(1)} pts</span></span></div>
                              <button onClick={() => setStudents(students.filter(x => x.id !== s.id))} className="text-red-400 opacity-0 group-hover:opacity-100 transition-opacity p-2"><Trash2 className="w-4 h-4" /></button>
                            </div>
                          </div>
                          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
                            {exercises.map(ex => {
                              const sub = validSubmissions.find(sub => sub.exerciseId === ex.id);
                              if (!sub) return <div key={ex.id} className="bg-slate-50/50 p-3 rounded-xl border border-dashed border-slate-100 text-[10px] text-slate-400 flex justify-between"><span>{ex.title}</span> <span>N/A</span></div>;
                              const exScore = (Object.values(sub.results) as GradingResult[]).reduce((a, r) => a + (r.score || 0), 0);
                              const exMax = ex.questions.reduce((a, q) => a + q.maxPoints, 0);
                              return <div key={ex.id} className="bg-blue-50/50 p-3 rounded-xl border border-blue-100 text-[10px] text-blue-700 font-bold flex justify-between"><span>{ex.title}</span> <span>{exScore.toFixed(1)} / {exMax}</span></div>;
                            })}
                          </div>
                        </div>
                      );
                    })}
                    {students.length === 0 && <div className="p-24 bg-white rounded-[3rem] text-center text-slate-400 italic">Aucun étudiant configuré.</div>}
                 </div>
              </div>
            )}

            {currentView === AppView.GRADING && (
              <GradingSession exercises={exercises} students={students} submissions={submissions} setSubmissions={setSubmissions} projectName={projectName} />
            )}
          </div>
      </main>
    </div>
  );
};

// --- Grading Session Subcomponent ---

const GradingSession = ({ exercises, students, submissions, setSubmissions, projectName }: { exercises: Exercise[], students: Student[], submissions: Submission[], setSubmissions: React.Dispatch<any>, projectName: string }) => {
  const [sId, setSId] = useState(students[0]?.id || '');
  const [eId, setEId] = useState(exercises[0]?.id || '');
  const [isProcessing, setIsProcessing] = useState(false);
  const [activeImageIdx, setActiveImageIdx] = useState(0);
  const fileRef = useRef<HTMLInputElement>(null);

  const selectedEx = useMemo(() => exercises.find(e => e.id === eId), [exercises, eId]);
  const sub = useMemo(() => submissions.find(s => s.studentId === sId && s.exerciseId === eId), [submissions, sId, eId]);

  useEffect(() => { setActiveImageIdx(0); }, [sId, eId]);

  const rotatePage = (idx: number, direction: 'left' | 'right') => {
    setSubmissions((prev: Submission[]) => prev.map(s => {
      if (s.studentId === sId && s.exerciseId === eId) {
        const rots = [...(s.rotations || Array(s.imageUrls.length).fill(0))];
        const cur = rots[idx] || 0;
        rots[idx] = direction === 'right' ? (cur + 90) % 360 : (cur - 90 + 360) % 360;
        return { ...s, rotations: rots };
      }
      return s;
    }));
  };

  const exportStudentPDF = () => {
    const student = students.find(s => s.id === sId);
    if (!student || !sub || !selectedEx) return;
    const doc = new jsPDF();
    const pageWidth = doc.internal.pageSize.getWidth();
    const scoreTotal = (Object.values(sub.results) as GradingResult[]).reduce((a, r) => a + (r.score || 0), 0);
    const maxTotal = selectedEx.questions.reduce((a, q) => a + q.maxPoints, 0);

    doc.setFontSize(22); doc.setTextColor(30, 64, 175);
    doc.text(`${scoreTotal.toFixed(1)} / ${maxTotal.toFixed(1)} - Copie : ${student.name}`, 15, 20);
    doc.setFontSize(14); doc.setTextColor(100);
    doc.text(`Exercice : ${selectedEx.title} | Session : ${projectName}`, 15, 30);
    doc.setDrawColor(200); doc.line(15, 35, pageWidth - 15, 35);

    const tableData = selectedEx.questions.map(q => {
      const res = sub.results[q.id] as GradingResult | undefined;
      return [ q.text, res?.transcription || "...", res?.feedback || "...", `${res?.score || 0}/${q.maxPoints}` ];
    });

    autoTable(doc, {
      startY: 45, head: [['Question', 'Transcription', 'Remarques', 'Note']], body: tableData,
      styles: { fontSize: 9 }, headStyles: { fillColor: [30, 64, 175] },
      alternateRowStyles: { fillColor: [245, 247, 250] },
      columnStyles: { 0: { cellWidth: 50 }, 1: { cellWidth: 50 }, 2: { cellWidth: 'auto' }, 3: { cellWidth: 20, halign: 'center' } }
    });
    doc.save(`${student.name.replace(/\s+/g, '_')}_${selectedEx.title.replace(/\s+/g, '_')}.pdf`);
  };

  return (
    <div className="flex flex-col lg:flex-row gap-6 h-[calc(100vh-140px)] animate-in fade-in">
       <div className="w-full lg:w-80 bg-white rounded-[2.5rem] p-6 flex flex-col gap-6 shadow-sm border border-slate-200">
          <div><label className="text-[10px] font-black uppercase text-slate-400 block mb-2 px-1">Candidat</label><select value={sId} onChange={e => setSId(e.target.value)} className="w-full p-4 bg-slate-50 border border-slate-200 rounded-2xl text-sm font-bold outline-none cursor-pointer hover:border-blue-300 transition-colors">{students.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}</select></div>
          <div><label className="text-[10px] font-black uppercase text-slate-400 block mb-2 px-1">Sujet</label><select value={eId} onChange={e => setEId(e.target.value)} className="w-full p-4 bg-slate-50 border border-slate-200 rounded-2xl text-sm font-bold outline-none cursor-pointer hover:border-blue-300 transition-colors">{exercises.map(e => <option key={e.id} value={e.id}>{e.title}</option>)}</select></div>
          
          <Button variant="secondary" onClick={exportStudentPDF} disabled={!sub || sub.status !== 'graded'} className="w-full gap-2 text-indigo-600 border-indigo-100 hover:bg-indigo-50"><FileText className="w-4 h-4" /> Export PDF Individuel</Button>

          <div className="flex-1 overflow-y-auto space-y-3">
             <div className="flex justify-between items-center"><label className="text-[10px] font-black uppercase text-slate-400">Pages ({sub?.imageUrls?.length || 0})</label></div>
             <div className="grid grid-cols-2 gap-2">
                {sub?.imageUrls?.map((u, i) => (
                  <div key={i} className={`relative aspect-[3/4] rounded-xl border-2 overflow-hidden cursor-pointer transition-all ${activeImageIdx === i ? 'border-blue-500 ring-4 ring-blue-50' : 'border-slate-100 hover:border-slate-300'}`} onClick={() => setActiveImageIdx(i)}>
                    <img src={u} className="w-full h-full object-cover" style={{ transform: `rotate(${(sub.rotations || [])[i] || 0}deg)` }} />
                  </div>
                ))}
                <button onClick={() => fileRef.current?.click()} className="aspect-[3/4] rounded-xl border-2 border-dashed border-slate-200 flex flex-col items-center justify-center text-slate-300 hover:bg-slate-50 transition-all"><Upload className="w-5 h-5" /></button>
             </div>
          </div>
          <Button variant="gradient" className="w-full py-4 rounded-2xl shadow-xl font-black uppercase" isLoading={isProcessing} disabled={!sub?.imageUrls?.length} onClick={async () => {
             setIsProcessing(true); try { 
               const r = await gradeExercise(selectedEx!, sub!.imageUrls); 
               setSubmissions((prev: Submission[]) => prev.map(s => (s.studentId === sId && s.exerciseId === eId) ? { ...s, results: r, status: 'graded' as const } : s)); 
             } catch (err: any) { alert("Délai ou Quota API atteint."); } finally { setIsProcessing(false); }
          }}><Sparkles className="w-4 h-4 mr-2" /> CORRIGER COPIE</Button>
          <input type="file" ref={fileRef} className="hidden" accept="image/*" multiple onChange={async e => {
             const files = e.target.files; if (!files) return;
             const urls: string[] = [];
             for (let i=0; i<files.length; i++) { const compressed = await compressImage(await new Promise<string>(r => { const f = new FileReader(); f.onloadend = () => r(f.result as string); f.readAsDataURL(files[i]); })); urls.push(compressed); }
             setSubmissions((prev: Submission[]) => {
                const idx = prev.findIndex(s => s.studentId === sId && s.exerciseId === eId);
                if (idx >= 0) { const c = [...prev]; c[idx] = { ...c[idx], imageUrls: [...c[idx].imageUrls, ...urls], rotations: [...(c[idx].rotations || Array(c[idx].imageUrls.length).fill(0)), ...Array(urls.length).fill(0)], status: 'pending', results: {} }; return c; }
                return [...prev, { id: crypto.randomUUID(), studentId: sId, exerciseId: eId, imageUrls: urls, rotations: Array(urls.length).fill(0), results: {}, status: 'pending' }];
             });
          }} />
       </div>

       <div className="flex-1 bg-slate-900 rounded-[2.5rem] border border-slate-300 flex flex-col lg:flex-row overflow-hidden shadow-2xl relative">
          <div className="flex-1 relative flex items-center justify-center p-4">
             {sub?.imageUrls?.[activeImageIdx] ? ( 
               <div className="relative w-full h-full flex items-center justify-center">
                 <img src={sub.imageUrls[activeImageIdx]} className="max-h-full max-w-full object-contain rounded shadow-2xl border border-white/5 transition-transform" style={{ transform: `rotate(${(sub.rotations || [])[activeImageIdx] || 0}deg)` }} />
                 <div className="absolute top-4 right-4 flex gap-2">
                    <button onClick={() => rotatePage(activeImageIdx, 'left')} className="p-2 bg-white/10 hover:bg-white/20 text-white rounded-xl backdrop-blur-md transition-all"><RotateCcw className="w-5 h-5" /></button>
                    <button onClick={() => rotatePage(activeImageIdx, 'right')} className="p-2 bg-white/10 hover:bg-white/20 text-white rounded-xl backdrop-blur-md transition-all"><RotateCw className="w-5 h-5" /></button>
                 </div>
               </div>
             ) : (
               <div className="text-slate-600 flex flex-col items-center gap-3 opacity-20"><ImageIcon className="w-16 h-16" /><p className="text-xs font-black uppercase">Aucune page</p></div>
             )}
             {isProcessing && <div className="absolute inset-0 bg-slate-950/80 backdrop-blur-md flex flex-col items-center justify-center text-white z-10"><Brain className="w-14 h-14 mb-4 animate-pulse text-blue-400" /><p className="font-black uppercase text-xs tracking-widest">Correction intelligente...</p></div>}
          </div>
          <div className="w-full lg:w-96 bg-white border-l border-slate-200 p-8 overflow-y-auto">
             <div className="flex justify-between items-center mb-8 border-b pb-4"><h4 className="text-[10px] font-black uppercase text-slate-400 tracking-widest flex items-center gap-2">Résultats {sub?.status === 'graded' && <CheckCircle className="w-4 h-4 text-green-500" />}</h4></div>
             {sub?.status === 'graded' ? (
                <div className="space-y-6">
                   <div className="p-6 bg-gradient-to-br from-blue-600 to-indigo-600 rounded-3xl text-white shadow-xl">
                     <p className="text-[10px] font-black uppercase opacity-60">Note Exercice</p>
                     <div className="flex items-baseline gap-1 mt-1"><span className="text-4xl font-black">{(Object.values(sub.results) as GradingResult[]).reduce((a, r) => a + (r.score || 0), 0).toFixed(1)}</span><span className="text-sm opacity-60">/ {selectedEx?.questions.reduce((a, q) => a + q.maxPoints, 0)}</span></div>
                   </div>
                   <div className="space-y-4">
                      {selectedEx?.questions.map(q => {
                         const res = sub.results[q.id] as GradingResult | undefined;
                         return res ? (
                           <div key={q.id} className="bg-slate-50 p-4 rounded-2xl border border-slate-100 shadow-sm hover:bg-white transition-all cursor-pointer" onClick={() => { if(typeof res.pageIndex === 'number') setActiveImageIdx(res.pageIndex); }}>
                              <div className="flex justify-between items-start mb-2"><span className="text-[9px] font-black text-slate-400 uppercase">Q {q.number}</span><span className={`text-[9px] font-black px-2 py-1 rounded-lg ${res.score >= q.maxPoints * 0.5 ? 'bg-green-100 text-green-700' : 'bg-red-100 text-red-700'}`}>{res.score.toFixed(1)} / {q.maxPoints}</span></div>
                              <p className="text-[11px] font-bold text-slate-700 mb-2">{q.text}</p>
                              {res.transcription && <div className="bg-white p-3 rounded-xl border border-slate-200 mb-2 italic text-[10px] text-slate-500">"{res.transcription}"</div>}
                              <p className="text-[10px] text-slate-500 leading-relaxed bg-blue-50/50 p-2.5 rounded-lg border border-blue-50">{res.feedback}</p>
                              {typeof res.pageIndex === 'number' && sub.imageUrls.length > 1 && <div className="mt-2 text-[8px] font-black text-blue-400 uppercase">Page {res.pageIndex + 1}</div>}
                           </div>
                         ) : null;
                      })}
                   </div>
                </div>
             ) : <div className="text-center py-24 text-slate-200"><FileText className="w-12 h-12 mx-auto mb-4 opacity-20" /><p className="text-[10px] font-black uppercase tracking-[0.2em]">Charger une copie</p></div>}
          </div>
       </div>
    </div>
  );
};

export default App;
