
import React, { useState, useRef, useEffect, useMemo } from 'react';
import { 
  Plus, 
  Trash2, 
  Users, 
  BookOpen, 
  CheckCircle, 
  Upload, 
  Brain, 
  LayoutDashboard, 
  PenTool, 
  Sparkles, 
  ArrowLeft, 
  Save, 
  X, 
  FileCheck, 
  FolderOpen, 
  RotateCcw, 
  HardDriveDownload, 
  HardDriveUpload,
  Info,
  ListPlus,
  UserPlus,
  Files,
  Image as ImageIcon,
  FileText,
  AlertCircle,
  CopyPlus,
  Edit2,
  Check,
  Target,
  Download,
  FileSpreadsheet,
  MessageSquareText,
  ChevronRight,
  BarChart3,
  Database,
  Activity,
  ClipboardCheck,
  Eye,
  FileJson
} from 'lucide-react';
import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import { Button } from './components/Button';
import { Input } from './components/Input';
import { AppView, Question, QuestionType, Student, Submission, Exercise, GradingResult } from './types';
import { gradeExercise, parseExamContent, solveQuestion, refineCorrectAnswer } from './services/geminiService';

// --- Utils ---

const getStorageUsage = () => {
  let total = 0;
  for (const key in localStorage) {
    if (localStorage.hasOwnProperty(key)) {
      total += (localStorage[key].length * 2);
    }
  }
  const limit = 5242880;
  return {
    percentage: Math.min(100, (total / limit) * 100),
    usedMB: (total / (1024 * 1024)).toFixed(2)
  };
};

const getApiUsageCount = () => {
  try {
    const log: number[] = JSON.parse(localStorage.getItem('api_usage_log') || '[]');
    const options: Intl.DateTimeFormatOptions = { 
      timeZone: 'America/Los_Angeles', 
      year: 'numeric', 
      month: 'numeric', 
      day: 'numeric' 
    };
    const currentPacificDay = new Date().toLocaleDateString('en-US', options);
    return log.filter(timestamp => {
      const requestPacificDay = new Date(timestamp).toLocaleDateString('en-US', options);
      return requestPacificDay === currentPacificDay;
    }).length;
  } catch (e) {
    return 0;
  }
};

const compressImage = async (base64Str: string, maxWidth = 1200, quality = 0.7): Promise<string> => {
  return new Promise((resolve) => {
    const img = new Image();
    img.src = base64Str;
    img.onload = () => {
      const canvas = document.createElement('canvas');
      let width = img.width;
      let height = img.height;
      if (width > maxWidth) {
        height = (height * maxWidth) / width;
        width = maxWidth;
      }
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      ctx?.drawImage(img, 0, 0, width, height);
      resolve(canvas.toDataURL('image/jpeg', quality));
    };
  });
};

const safeSave = (key: string, value: string) => {
  try {
    localStorage.setItem(key, value);
  } catch (e) {
    console.error("Erreur de sauvegarde localStorage:", e);
    if (e instanceof DOMException && (e.code === 22 || e.code === 1014 || e.name === 'QuotaExceededError')) {
       if (!window.sessionStorage.getItem('quota_alert_shown')) {
         alert("⚠️ MÉMOIRE SATURÉE : Le navigateur ne peut plus stocker d'images supplémentaires.");
         window.sessionStorage.setItem('quota_alert_shown', 'true');
       }
    }
  }
};

const downloadFile = (content: string, filename: string, contentType: string) => {
  const blob = new Blob([content], { type: contentType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.setAttribute('download', filename);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
};

// --- Main App Component ---

const App: React.FC = () => {
  const [hasEntered, setHasEntered] = useState(false);
  const [currentView, setCurrentView] = useState<AppView>(AppView.DASHBOARD);
  const fileImportRef = useRef<HTMLInputElement>(null);
  const [storageStatus, setStorageStatus] = useState(getStorageUsage());
  const [apiUsageCount, setApiUsageCount] = useState(getApiUsageCount());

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
  const [submissions, setSubmissions] = useState<Submission[]>(() => {
    const saved = localStorage.getItem('submissions');
    return saved ? JSON.parse(saved) : [];
  });

  // États de l'Editeur
  const [editorMode, setEditorMode] = useState<'list' | 'create'>(() => (localStorage.getItem('editor_mode') as 'list' | 'create') || 'list');
  const [editingId, setEditingId] = useState<string | null>(() => localStorage.getItem('editing_id'));
  const [exerciseTitle, setExerciseTitle] = useState(() => localStorage.getItem('editor_title') || '');
  const [stagedQuestions, setStagedQuestions] = useState<Question[]>(() => {
    const saved = localStorage.getItem('editor_questions');
    return saved ? JSON.parse(saved) : [];
  });
  const [selectedExtractionType, setSelectedExtractionType] = useState<QuestionType>(QuestionType.MULTIPLE_CHOICE);
  const [bulkText, setBulkText] = useState('');
  const [isParsing, setIsParsing] = useState(false);

  // États des Étudiants
  const [isBulkStudentMode, setIsBulkStudentMode] = useState(false);
  const [bulkStudentText, setBulkStudentText] = useState('');

  // Persistance Automatique
  useEffect(() => { safeSave('exam_grader_project_name', projectName); setStorageStatus(getStorageUsage()); }, [projectName]);
  useEffect(() => { safeSave('exercises', JSON.stringify(exercises)); setStorageStatus(getStorageUsage()); }, [exercises]);
  useEffect(() => { safeSave('students', JSON.stringify(students)); setStorageStatus(getStorageUsage()); }, [students]);
  useEffect(() => { safeSave('submissions', JSON.stringify(submissions)); setStorageStatus(getStorageUsage()); }, [submissions]);
  
  useEffect(() => {
    safeSave('editor_mode', editorMode);
    safeSave('editing_id', editingId || '');
    safeSave('editor_title', exerciseTitle);
    safeSave('editor_questions', JSON.stringify(stagedQuestions));
    setStorageStatus(getStorageUsage());
  }, [editorMode, editingId, exerciseTitle, stagedQuestions]);

  useEffect(() => {
    const handleApiUpdate = () => setApiUsageCount(getApiUsageCount());
    window.addEventListener('api_call_recorded', handleApiUpdate);
    const interval = setInterval(handleApiUpdate, 60000);
    return () => {
      window.removeEventListener('api_call_recorded', handleApiUpdate);
      clearInterval(interval);
    };
  }, []);

  // --- ACTIONS ---

  const resetProject = () => {
    if (confirm("Confirmer la suppression totale des données de la session ?")) {
      setExercises([]); setStudents([]); setSubmissions([]); setProjectName(''); setStagedQuestions([]); setExerciseTitle(''); setHasEntered(false);
      localStorage.clear(); sessionStorage.clear(); setCurrentView(AppView.DASHBOARD); setStorageStatus(getStorageUsage()); setApiUsageCount(0);
    }
  };

  const exportProject = () => {
    const apiUsageLog = JSON.parse(localStorage.getItem('api_usage_log') || '[]');
    const data = { 
      version: "4.0", 
      timestamp: new Date().toISOString(), 
      projectName, 
      exercises, 
      students, 
      submissions,
      apiUsageLog 
    };
    downloadFile(JSON.stringify(data, null, 2), `${projectName.replace(/\s+/g, '_')}_backup.json`, 'application/json');
  };

  const exportGlobalGradesCSV = () => {
    if (students.length === 0) return;
    
    // En-têtes : Nom, Titres des exercices..., Total
    const headers = ["Nom de l'étudiant", ...exercises.map(ex => ex.title), "Note Totale Cumulée"];
    
    const rows = students.map(student => {
      let rowTotal = 0;
      const exerciseScores = exercises.map(ex => {
        const sub = submissions.find(s => s.studentId === student.id && s.exerciseId === ex.id && s.status === 'graded');
        if (sub) {
          const score = (Object.values(sub.results) as GradingResult[]).reduce((acc: number, r: GradingResult) => acc + (r.score || 0), 0);
          rowTotal += score;
          return score.toString();
        }
        return "0";
      });
      return [student.name, ...exerciseScores, rowTotal.toString()];
    });

    const csvContent = ["\ufeff" + headers.join(","), ...rows.map(r => r.map(cell => `"${cell}"`).join(","))].join("\n");
    downloadFile(csvContent, `recapitulatif_global_notes.csv`, 'text/csv;charset=utf-8;');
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
            
            // Restauration intelligente des quotas API
            if (data.apiUsageLog) {
              const currentLog: number[] = JSON.parse(localStorage.getItem('api_usage_log') || '[]');
              const mergedLog = Array.from(new Set([...currentLog, ...data.apiUsageLog])).sort((a, b) => a - b);
              localStorage.setItem('api_usage_log', JSON.stringify(mergedLog));
              window.dispatchEvent(new Event('api_call_recorded'));
            }

            setHasEntered(true); 
            setStorageStatus(getStorageUsage()); 
            setApiUsageCount(getApiUsageCount());
        } catch (err) { alert("Format JSON invalide."); }
    };
    reader.readAsText(file); e.target.value = '';
  };

  const handleEditExercise = (ex: Exercise) => {
    setEditingId(ex.id); setExerciseTitle(ex.title); setStagedQuestions(JSON.parse(JSON.stringify(ex.questions))); setEditorMode('create'); setCurrentView(AppView.EXAM_EDITOR);
  };

  const handleBulkAddStudents = () => {
    if (!bulkStudentText.trim()) return;
    const names = bulkStudentText.split('\n').map(n => n.trim()).filter(n => n.length > 0);
    const newStudents = names.map(name => ({ id: crypto.randomUUID(), name }));
    setStudents([...students, ...newStudents]); setBulkStudentText(''); setIsBulkStudentMode(false);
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
            <Button onClick={() => setHasEntered(true)} variant="gradient" className="w-full py-4 text-lg rounded-2xl font-black uppercase shadow-xl" disabled={!projectName.trim()}>
              C'est parti
            </Button>
            
            <div className="flex items-center gap-4 py-1">
              <div className="h-px flex-1 bg-slate-100"></div>
              <span className="text-[10px] font-black text-slate-300 uppercase">ou</span>
              <div className="h-px flex-1 bg-slate-100"></div>
            </div>

            <Button onClick={() => fileImportRef.current?.click()} variant="secondary" className="w-full py-4 rounded-2xl font-black uppercase border-slate-200 text-slate-600 hover:bg-slate-50 transition-all">
              <FolderOpen className="w-5 h-5 mr-3 text-indigo-500" /> Charger un projet
            </Button>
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
                <button key={item.v} onClick={() => setCurrentView(item.v)} className={`w-full flex items-center gap-4 px-6 py-4 rounded-2xl transition-all text-[10px] font-black uppercase tracking-widest ${currentView === item.v ? 'bg-blue-600 text-white shadow-xl shadow-blue-500/20' : 'text-slate-500 hover:bg-slate-50'}`}>
                    <item.i className="w-4 h-4" /> <span>{item.l}</span>
                </button>
            ))}
        </nav>
        
        <div className="px-6 mb-4 space-y-3">
          <div className="bg-slate-50 rounded-2xl p-4 border border-slate-100">
             <div className="flex items-center justify-between mb-2">
                <span className="text-[8px] font-black text-slate-400 uppercase flex items-center gap-1"><Database className="w-3 h-3" /> Mémoire locale</span>
                <span className="text-[8px] font-black text-slate-500">{storageStatus.usedMB} Mo / 5 Mo</span>
             </div>
             <div className="w-full h-1.5 bg-slate-200 rounded-full overflow-hidden">
                <div className={`h-full transition-all duration-500 ${storageStatus.percentage > 90 ? 'bg-red-500' : 'bg-blue-500'}`} style={{ width: `${storageStatus.percentage}%` }} />
             </div>
          </div>
          <div className="bg-slate-50 rounded-2xl p-4 border border-slate-100">
             <div className="flex items-center justify-between mb-2">
                <span className="text-[8px] font-black text-slate-400 uppercase flex items-center gap-1"><Activity className="w-3 h-3" /> Quota Quotidien (CA)</span>
                <span className="text-[8px] font-black text-slate-500">{apiUsageCount} / 1500</span>
             </div>
             <div className="w-full h-1.5 bg-slate-200 rounded-full overflow-hidden">
                <div className={`h-full transition-all duration-500 ${apiUsageCount > 1400 ? 'bg-red-500' : apiUsageCount > 1000 ? 'bg-orange-500' : 'bg-indigo-500'}`} style={{ width: `${Math.min(100, (apiUsageCount / 1500) * 100)}%` }} />
             </div>
             <p className="text-[7px] font-bold text-slate-400 mt-2 uppercase">Reset à 00h00 Mountain View (09h FR)</p>
          </div>
        </div>

        <div className="p-6 border-t border-slate-100 bg-slate-50/50 space-y-3">
            <button onClick={exportProject} className="w-full flex items-center gap-3 px-4 py-2 text-[10px] font-bold text-slate-600 hover:bg-white rounded-xl border border-transparent hover:border-slate-200"><HardDriveDownload className="w-4 h-4" /> Export Projet</button>
            <button onClick={() => fileImportRef.current?.click()} className="w-full flex items-center gap-3 px-4 py-2 text-[10px] font-bold text-slate-600 hover:bg-white rounded-xl border border-transparent hover:border-slate-200"><HardDriveUpload className="w-4 h-4" /> Import Autre</button>
            <button onClick={resetProject} className="w-full flex items-center gap-3 px-4 py-2 text-[10px] font-bold text-red-600 hover:bg-red-50 rounded-xl mt-4"><RotateCcw className="w-4 h-4" /> Nouvelle Session</button>
            <input type="file" ref={fileImportRef} className="hidden" accept=".json" onChange={importProject} />
        </div>
      </aside>

      <main className="flex-1 overflow-y-auto bg-slate-50 p-12">
          <div className="max-w-6xl mx-auto">
            {currentView === AppView.DASHBOARD && (
              <div className="space-y-8 animate-in fade-in duration-500">
                <h2 className="text-3xl font-extrabold text-slate-900 tracking-tight">Tableau de Bord</h2>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
                  <div className="bg-white p-8 rounded-[2.5rem] border border-slate-100 shadow-sm transition-all hover:shadow-md"><BookOpen className="text-blue-500 mb-4 w-10 h-10" /><h3 className="text-5xl font-black text-slate-800 tracking-tighter">{exercises.length}</h3><p className="text-xs font-black text-slate-400 uppercase mt-1">Sujets</p></div>
                  <div className="bg-white p-8 rounded-[2.5rem] border border-slate-100 shadow-sm transition-all hover:shadow-md"><Users className="text-indigo-500 mb-4 w-10 h-10" /><h3 className="text-5xl font-black text-slate-800 tracking-tighter">{students.length}</h3><p className="text-xs font-black text-slate-400 uppercase mt-1">Élèves</p></div>
                  <div className="bg-white p-8 rounded-[2.5rem] border border-slate-100 shadow-sm transition-all hover:shadow-md"><CheckCircle className="text-green-500 mb-4 w-10 h-10" /><h3 className="text-5xl font-black text-slate-800 tracking-tighter">{submissions.filter(s => s.status === 'graded').length}</h3><p className="text-xs font-black text-slate-400 uppercase mt-1">Corrigés</p></div>
                </div>
              </div>
            )}

            {currentView === AppView.EXAM_EDITOR && (
              <div className="animate-in fade-in duration-500">
                {editorMode === 'list' ? (
                  <div className="space-y-6">
                    <div className="flex justify-between items-center">
                      <div><h2 className="text-3xl font-extrabold text-slate-900 tracking-tight">Banque d'Examens</h2></div>
                      <Button onClick={() => { setEditorMode('create'); setEditingId(null); setExerciseTitle(''); setStagedQuestions([]); }} variant="gradient" className="gap-2 px-6"><Plus className="w-5 h-5" /> Nouveau</Button>
                    </div>
                    {exercises.length === 0 ? (
                      <div className="p-24 bg-white rounded-[3rem] text-center border border-slate-200"><BookOpen className="w-12 h-12 text-slate-100 mx-auto mb-4" /><p className="text-slate-400 font-bold uppercase text-[10px]">Aucun examen créé</p></div>
                    ) : (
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
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="space-y-8 pb-20">
                     <div className="flex items-center gap-4">
                        <button onClick={() => { setEditorMode('list'); setStagedQuestions([]); setExerciseTitle(''); }} className="p-3 bg-white rounded-2xl border border-slate-200"><ArrowLeft className="w-5 h-5 text-slate-600" /></button>
                        <h2 className="text-2xl font-bold text-slate-900">{editingId ? 'Modifier l\'Examen' : 'Nouvel Examen'}</h2>
                     </div>
                     <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
                        <div className="lg:col-span-1 space-y-6">
                           <div className="bg-white p-6 rounded-3xl border border-slate-200 shadow-sm"><Input label="Titre de l'examen" value={exerciseTitle} onChange={e => setExerciseTitle(e.target.value)} /></div>
                           <div className="bg-slate-900 rounded-3xl p-6 text-white shadow-xl">
                              <div className="flex items-center gap-2 mb-4 text-xs font-black uppercase text-blue-400"><Sparkles className="w-4 h-4" /> Extraction IA</div>
                              <div className="flex bg-slate-800 p-1 rounded-xl mb-4">
                                 <button onClick={() => setSelectedExtractionType(QuestionType.MULTIPLE_CHOICE)} className={`flex-1 py-1.5 rounded-lg text-[9px] font-black ${selectedExtractionType === QuestionType.MULTIPLE_CHOICE ? 'bg-blue-600 text-white' : 'text-slate-400'}`}>QCM</button>
                                 <button onClick={() => setSelectedExtractionType(QuestionType.TEXT)} className={`flex-1 py-1.5 rounded-lg text-[9px] font-black ${selectedExtractionType === QuestionType.TEXT ? 'bg-blue-600 text-white' : 'text-slate-400'}`}>TEXTE</button>
                              </div>
                              <textarea className="w-full h-40 p-4 bg-slate-800 border-none rounded-2xl text-[11px] outline-none mb-4 resize-none" placeholder="Collez l'énoncé brut ici..." value={bulkText} onChange={e => setBulkText(e.target.value)} />
                              <Button variant="gradient" className="w-full text-xs" isLoading={isParsing} disabled={!bulkText.trim()} onClick={async () => {
                                setIsParsing(true);
                                try {
                                  const q = await parseExamContent(bulkText, selectedExtractionType, 2, 0.5);
                                  setStagedQuestions([...stagedQuestions, ...q]);
                                  setBulkText('');
                                } catch (err: any) { alert(err.message || "Erreur lors de l'analyse."); } finally { setIsParsing(false); }
                              }}>Analyser</Button>
                           </div>
                        </div>
                        <div className="lg:col-span-2 space-y-4">
                           <div className="flex justify-between items-center"><h3 className="text-xs font-black uppercase text-slate-400">Questions ({stagedQuestions.length})</h3><Button variant="secondary" onClick={() => setStagedQuestions([...stagedQuestions, { id: crypto.randomUUID(), number: `${stagedQuestions.length + 1}`, text: '', type: QuestionType.TEXT, maxPoints: 2, correctAnswer: '' }])} className="text-[10px] font-black"><Plus className="w-3 h-3 mr-1" /> AJOUTER</Button></div>
                           {stagedQuestions.map((q, idx) => (
                             <div key={q.id} className="bg-white p-6 rounded-[2rem] border border-slate-200 shadow-sm relative group hover:border-blue-300 transition-all">
                                <button onClick={() => setStagedQuestions(stagedQuestions.filter(x => x.id !== q.id))} className="absolute top-4 right-4 text-slate-200 hover:text-red-500 p-2"><X className="w-4 h-4" /></button>
                                <div className="flex gap-4">
                                   <div className="w-10 h-10 bg-slate-50 rounded-xl flex items-center justify-center text-xs font-black text-slate-300 shrink-0">{idx+1}</div>
                                   <div className="flex-1 space-y-4">
                                      <textarea className="w-full bg-slate-50 border-none rounded-xl p-4 text-sm font-semibold outline-none focus:ring-1 focus:ring-blue-100" value={q.text} onChange={e => {
                                        const n = [...stagedQuestions]; n[idx].text = e.target.value; setStagedQuestions(n);
                                      }} placeholder="Saisissez l'énoncé de la question..." rows={2} />
                                      <div className="bg-slate-50 p-4 rounded-2xl border border-slate-100">
                                         <div className="flex items-center justify-between mb-2">
                                            <div className="flex gap-1 items-center">
                                               <button onClick={() => { const n = [...stagedQuestions]; n[idx].type = QuestionType.MULTIPLE_CHOICE; setStagedQuestions(n); }} className={`px-3 py-1 rounded-lg text-[9px] font-black ${q.type === QuestionType.MULTIPLE_CHOICE ? 'bg-indigo-600 text-white' : 'bg-white border text-slate-400'}`}>QCM</button>
                                               <button onClick={() => { const n = [...stagedQuestions]; n[idx].type = QuestionType.TEXT; setStagedQuestions(n); }} className={`px-3 py-1 rounded-lg text-[9px] font-black ${q.type === QuestionType.TEXT ? 'bg-indigo-600 text-white' : 'bg-white border text-slate-400'}`}>TEXTE</button>
                                               <div className="ml-4 flex items-center gap-2 bg-white px-3 py-1 rounded-lg border border-slate-200">
                                                  <Target className="w-3 h-3 text-slate-400" />
                                                  <span className="text-[9px] font-black uppercase text-slate-400">Barème :</span>
                                                  <input type="number" className="w-10 bg-transparent text-[10px] font-black text-indigo-600 outline-none text-center" value={q.maxPoints} onChange={e => {
                                                      const n = [...stagedQuestions]; n[idx].maxPoints = parseFloat(e.target.value) || 0; setStagedQuestions(n);
                                                  }} />
                                               </div>
                                            </div>
                                            <div className="flex gap-2">
                                              <button onClick={async () => { const a = await solveQuestion(q); const n = [...stagedQuestions]; n[idx].correctAnswer = a; setStagedQuestions(n); }} className="text-[10px] font-bold text-blue-600 flex items-center gap-1 hover:text-blue-700"><Brain className="w-3 h-3" /> IA</button>
                                              <button onClick={async () => { const a = await refineCorrectAnswer(q.correctAnswer); const n = [...stagedQuestions]; n[idx].correctAnswer = a; setStagedQuestions(n); }} className="text-[10px] font-bold text-indigo-600 flex items-center gap-1 hover:text-indigo-700"><Sparkles className="w-3 h-3" /> AFFINER</button>
                                            </div>
                                         </div>
                                         <textarea className="w-full bg-white border border-slate-200 rounded-xl p-3 text-xs outline-none min-h-[60px]" value={q.correctAnswer} onChange={e => {
                                           const n = [...stagedQuestions]; n[idx].correctAnswer = e.target.value; setStagedQuestions(n);
                                         }} placeholder="Saisissez le corrigé type ici..." />
                                      </div>
                                   </div>
                                </div>
                             </div>
                           ))}
                        </div>
                     </div>
                     <div className="fixed bottom-8 left-1/2 -translate-x-1/2 w-full max-w-sm px-4 z-40">
                        <Button variant="primary" className="w-full py-4 rounded-2xl font-black shadow-2xl" onClick={() => {
                          if (!exerciseTitle.trim()) return alert("Le titre de l'examen est requis.");
                          if (editingId) { setExercises(exercises.map(ex => ex.id === editingId ? { ...ex, title: exerciseTitle, questions: [...stagedQuestions] } : ex)); } 
                          else { setExercises([...exercises, { id: crypto.randomUUID(), title: exerciseTitle, createdAt: new Date(), questions: [...stagedQuestions] }]); }
                          setEditorMode('list'); setStagedQuestions([]); setExerciseTitle('');
                        }}><Save className="w-4 h-4 mr-2" /> ENREGISTRER L'EXAMEN</Button>
                     </div>
                  </div>
                )}
              </div>
            )}

            {currentView === AppView.STUDENTS && (
              <div className="max-w-4xl mx-auto space-y-8 animate-in fade-in pb-20">
                 <div className="flex justify-between items-center">
                   <h2 className="text-3xl font-extrabold text-slate-900 tracking-tight">Gestion des Étudiants</h2>
                   <div className="flex gap-2">
                      <Button variant={!isBulkStudentMode ? 'primary' : 'secondary'} onClick={() => setIsBulkStudentMode(false)} className="gap-2"><UserPlus className="w-4 h-4" /> Un par un</Button>
                      <Button variant={isBulkStudentMode ? 'primary' : 'secondary'} onClick={() => setIsBulkStudentMode(true)} className="gap-2"><CopyPlus className="w-4 h-4" /> Ajout groupé</Button>
                   </div>
                 </div>

                 {!isBulkStudentMode ? (
                    <form onSubmit={e => {
                      e.preventDefault(); const input = (e.target as any).name; if (!input.value.trim()) return;
                      setStudents([...students, { id: crypto.randomUUID(), name: input.value.trim() }]); input.value = '';
                    }} className="bg-white p-3 rounded-[2rem] border border-slate-200 flex gap-2 shadow-sm animate-in slide-in-from-top-4">
                      <Input name="name" placeholder="Nom de l'étudiant..." className="flex-1 border-none focus:ring-0 text-lg font-bold" />
                      <Button type="submit" variant="primary" className="px-8 rounded-2xl">AJOUTER</Button>
                    </form>
                 ) : (
                    <div className="bg-white p-6 rounded-[2.5rem] border border-slate-200 shadow-sm animate-in slide-in-from-top-4 space-y-4">
                       <label className="text-[10px] font-black uppercase text-slate-400 block tracking-widest px-1">Collez votre liste de noms (un par ligne)</label>
                       <textarea className="w-full h-48 bg-slate-50 border border-slate-200 rounded-2xl p-6 text-sm font-bold outline-none focus:border-blue-400 transition-colors resize-none" placeholder="Jean Dupont&#10;Marie Curie..." value={bulkStudentText} onChange={e => setBulkStudentText(e.target.value)} />
                       <div className="flex justify-end gap-3"><Button variant="secondary" onClick={() => { setBulkStudentText(''); setIsBulkStudentMode(false); }}>Annuler</Button><Button variant="primary" onClick={handleBulkAddStudents} disabled={!bulkStudentText.trim()} className="px-8">IMPORTER ({bulkStudentText.split('\n').filter(n => n.trim()).length})</Button></div>
                    </div>
                 )}

                 <div className="space-y-4">
                    <div className="bg-slate-50 px-6 py-3 border-b border-slate-200 flex justify-between items-center rounded-t-[2rem]">
                       <span className="text-[10px] font-black uppercase text-slate-400 tracking-widest">Récapitulatif des notes ({students.length})</span>
                       <div className="flex gap-4">
                          {students.length > 0 && <button onClick={exportGlobalGradesCSV} className="text-[9px] font-black text-green-600 uppercase hover:underline flex items-center gap-1"><FileSpreadsheet className="w-3 h-3" /> Exporter le Récapitulatif Global</button>}
                          {students.length > 0 && <button onClick={() => confirm("Supprimer tout ?") && setStudents([])} className="text-[9px] font-black text-red-500 uppercase hover:underline">Supprimer tout</button>}
                       </div>
                    </div>
                    {students.length === 0 ? <div className="bg-white p-12 text-center text-slate-400 text-xs font-medium italic rounded-b-[2rem] border border-slate-200">Aucun élève.</div> :
                      students.map(s => {
                        const studentSubmissions = submissions.filter(sub => sub.studentId === s.id && sub.status === 'graded');
                        const totalScore = studentSubmissions.reduce((acc: number, sub: Submission) => acc + (Object.values(sub.results) as GradingResult[]).reduce((subAcc: number, r: GradingResult) => subAcc + (r.score || 0), 0), 0);
                        return (
                          <div key={s.id} className="bg-white p-6 rounded-[2rem] border border-slate-200 shadow-sm group hover:border-blue-200 transition-all flex flex-col gap-4">
                            <div className="flex justify-between items-center">
                              <div className="flex items-center gap-3"><div className="w-10 h-10 bg-slate-100 rounded-xl flex items-center justify-center text-slate-400 group-hover:text-blue-600 transition-colors"><Users className="w-5 h-5" /></div><span className="font-bold text-slate-800 text-lg">{s.name}</span></div>
                              <div className="flex items-center gap-4">
                                <div className="text-right"><span className="text-[10px] font-black text-slate-400 uppercase block">Total cumulé</span><span className="text-xl font-black text-blue-600">{totalScore.toFixed(1)} <span className="text-sm font-normal text-slate-300">pts</span></span></div>
                                <button onClick={() => setStudents(students.filter(x => x.id !== s.id))} className="text-slate-200 hover:text-red-500 p-2 opacity-0 group-hover:opacity-100 transition-all"><Trash2 className="w-4 h-4" /></button>
                              </div>
                            </div>
                            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
                              {exercises.map(ex => {
                                const sub = studentSubmissions.find(sub => sub.exerciseId === ex.id);
                                const exMax = ex.questions.reduce((a, q) => a + q.maxPoints, 0);
                                if (!sub) return <div key={ex.id} className="bg-slate-50/50 p-3 rounded-xl border border-dashed border-slate-100 flex items-center gap-3 text-[10px] text-slate-400"><div className="w-1.5 h-1.5 rounded-full bg-slate-200" /><span className="truncate">{ex.title}</span> <span className="ml-auto whitespace-nowrap">N/A</span></div>;
                                const exScore = (Object.values(sub.results) as GradingResult[]).reduce((a: number, r: GradingResult) => a + (r.score || 0), 0);
                                return <div key={ex.id} className="bg-blue-50/50 p-3 rounded-xl border border-blue-100 flex items-center gap-3 text-[10px] text-slate-700 font-bold"><div className="w-1.5 h-1.5 rounded-full bg-blue-400" /><span className="truncate">{ex.title}</span> <span className="ml-auto whitespace-nowrap text-blue-700">{exScore.toFixed(1)} / {exMax}</span></div>;
                              })}
                            </div>
                          </div>
                        );
                      })
                    }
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

// Fixed: Added projectName to Props interface and passed it from parent component
const GradingSession = ({ exercises, students, submissions, setSubmissions, projectName }: { exercises: Exercise[], students: Student[], submissions: Submission[], setSubmissions: React.Dispatch<any>, projectName: string }) => {
  const [sId, setSId] = useState(students[0]?.id || '');
  const [eId, setEId] = useState(exercises[0]?.id || '');
  const [isProcessing, setIsProcessing] = useState(false);
  const [activeImageIdx, setActiveImageIdx] = useState(0);
  const fileRef = useRef<HTMLInputElement>(null);

  const [editResultId, setEditResultId] = useState<string | null>(null);
  const [editScore, setEditScore] = useState<number>(0);
  const [editFeedback, setEditFeedback] = useState<string>('');
  const [editTranscription, setEditTranscription] = useState<string>('');
  
  const selectedEx = useMemo(() => exercises.find(e => e.id === eId), [exercises, eId]);
  const sub = useMemo(() => submissions.find(s => s.studentId === sId && s.exerciseId === eId), [submissions, sId, eId]);

  useEffect(() => { setActiveImageIdx(0); setEditResultId(null); }, [sId, eId]);

  const removeAll = () => {
    if (confirm("Vider toutes les images ?")) {
      setSubmissions((prev: Submission[]) => prev.map(s => (s.studentId === sId && s.exerciseId === eId) ? { ...s, imageUrls: [], results: {}, status: 'pending' as const } : s));
      setActiveImageIdx(0);
    }
  };

  const removeOne = (idx: number) => {
    setSubmissions((prev: Submission[]) => prev.map(s => {
        if (s.studentId === sId && s.exerciseId === eId) {
          const n = [...s.imageUrls]; n.splice(idx, 1);
          return { ...s, imageUrls: n, results: {}, status: 'pending' as const };
        }
        return s;
    }));
    setActiveImageIdx(prev => { const currentCount = sub?.imageUrls?.length || 0; if (prev >= currentCount - 1) return Math.max(0, currentCount - 2); return prev; });
  };

  const handleManualFinalize = (questionId: string) => {
    setSubmissions((prev: Submission[]) => prev.map(s => {
        if (s.studentId === sId && s.exerciseId === eId) {
          const updatedResults = { ...s.results };
          updatedResults[questionId] = { ...updatedResults[questionId], score: Number(editScore), feedback: editFeedback, transcription: editTranscription } as GradingResult;
          return { ...s, results: updatedResults };
        }
        return s;
    }));
    setEditResultId(null);
  };

  const exportCurrentGrades = () => {
    if (!selectedEx) return;
    const relevantSubmissions = submissions.filter(s => s.exerciseId === selectedEx.id && s.status === 'graded');
    const headers = ["Etudiant", "Note Totale", "Bareme Total", ...selectedEx.questions.map(q => `Q${q.number} (${q.maxPoints}pts)`)];
    const rows = relevantSubmissions.map(s => {
        const student = students.find(st => st.id === s.studentId);
        const totalScore = (Object.values(s.results) as GradingResult[]).reduce((acc: number, r: GradingResult) => acc + (r.score || 0), 0);
        const maxTotal = selectedEx.questions.reduce((acc, q) => acc + q.maxPoints, 0);
        const questionScores = selectedEx.questions.map(q => (s.results[q.id] as GradingResult | undefined)?.score ?? 0);
        return [student?.name || "Inconnu", totalScore, maxTotal, ...questionScores];
    });
    const csvContent = ["\ufeff" + headers.join(","), ...rows.map(r => r.map(cell => `"${cell}"`).join(","))].join("\n");
    downloadFile(csvContent, `scores_${selectedEx.title.replace(/\s+/g, '_')}.csv`, 'text/csv;charset=utf-8;');
  };

  const exportStudentPDF = () => {
    const student = students.find(s => s.id === sId);
    if (!student) return;

    const doc = new jsPDF();
    const pageWidth = doc.internal.pageSize.getWidth();
    const pageHeight = doc.internal.pageSize.getHeight();
    
    // Calcul de la note totale globale pour cet étudiant
    const studentSubmissions = submissions.filter(sub => sub.studentId === sId && sub.status === 'graded');
    const totalScore = studentSubmissions.reduce((acc: number, sub: Submission) => acc + (Object.values(sub.results) as GradingResult[]).reduce((subAcc: number, r: GradingResult) => subAcc + (r.score || 0), 0), 0);
    const totalMax = exercises.reduce((acc, ex) => acc + ex.questions.reduce((qAcc, q) => qAcc + q.maxPoints, 0), 0);

    // Titre et Infos Étudiant
    doc.setFontSize(22);
    doc.setTextColor(30, 64, 175); // Blue-800
    doc.text(`${totalScore.toFixed(1)} / ${totalMax.toFixed(1)} - Rapport : ${student.name}`, 15, 20);
    
    doc.setFontSize(14);
    doc.setTextColor(100);
    doc.text(`Session : ${projectName}`, 15, 30);
    
    doc.setDrawColor(200);
    doc.line(15, 35, pageWidth - 15, 35);

    let currentY = 45;

    // Pour chaque exercice
    exercises.forEach((ex, idx) => {
      const subEx = studentSubmissions.find(s => s.exerciseId === ex.id);
      
      if (currentY > 250) {
        doc.addPage();
        currentY = 20;
      }

      doc.setFontSize(16);
      doc.setTextColor(50);
      doc.text(`${idx + 1}. ${ex.title}`, 15, currentY);
      currentY += 10;

      if (!subEx) {
        doc.setFontSize(10);
        doc.setTextColor(150);
        doc.text("Aucune copie corrigée pour cet exercice.", 15, currentY);
        currentY += 15;
        return;
      }

      const tableData = ex.questions.map(q => {
        const res = subEx.results[q.id] as GradingResult | undefined;
        return [
          q.text,
          res?.transcription || "N/A",
          res?.feedback || "Aucun commentaire.",
          `${res?.score || 0} / ${q.maxPoints}`
        ];
      });

      autoTable(doc, {
        startY: currentY,
        head: [['Question', 'Votre Réponse', 'Remarques', 'Note']],
        body: tableData,
        styles: { fontSize: 9, cellPadding: 3 },
        headStyles: { fillColor: [30, 64, 175] },
        alternateRowStyles: { fillColor: [245, 247, 250] },
        columnStyles: {
          0: { cellWidth: 50 },
          1: { cellWidth: 50 },
          2: { cellWidth: 'auto' },
          3: { cellWidth: 20, halign: 'center' }
        },
        margin: { left: 15, right: 15 },
        didDrawPage: (data) => {
          currentY = data.cursor?.y || currentY;
        }
      });

      currentY += 20;
    });

    // Filigrane "Dr. C. Sedrati" sur toutes les pages en arrière-plan (utilisation de l'opacité)
    const pageCount = doc.internal.getNumberOfPages();
    // Angle calculé pour couvrir la diagonale maximale de la page (coin à coin)
    const diagonalAngle = (Math.atan2(pageHeight, pageWidth) * 180) / Math.PI;

    for (let i = 1; i <= pageCount; i++) {
      doc.setPage(i);
      doc.saveGraphicsState();
      
      // Configuration de la transparence (opacité) pour simuler un arrière-plan réel
      // Cela permet au filigrane d'être présent sans masquer le texte principal ni gêner la lecture
      try {
        if ((doc as any).GState) {
          const gState = new (doc as any).GState({ opacity: 0.1 });
          doc.setGState(gState);
        }
      } catch (err) {
        // Fallback en cas d'erreur de support GState
      }
      
      doc.setFontSize(90);
      doc.setTextColor(180, 180, 180); // Gris clair pour un filigrane discret
      
      // On centre le texte au milieu exact de la page, orienté selon la diagonale maximale
      // On utilise l'angle inverse (-diagonalAngle) pour l'orientation classique bas-gauche -> haut-droite
      doc.text("Dr. C. Sedrati", pageWidth / 2, pageHeight / 2, {
        align: 'center',
        angle: -diagonalAngle 
      });
      
      doc.restoreGraphicsState();
    }

    doc.save(`${student.name.replace(/\s+/g, '_')}.pdf`);
  };

  if (exercises.length === 0 || students.length === 0) return <div className="p-24 text-center text-slate-400">Configurez au moins un examen et un élève.</div>;

  return (
    <div className="flex flex-col lg:flex-row gap-6 h-[calc(100vh-140px)] animate-in fade-in">
       <div className="w-full lg:w-80 bg-white rounded-[2.5rem] p-6 flex flex-col gap-6 shadow-sm border border-slate-200">
          <div className="flex justify-between items-center"><label className="text-[10px] font-black uppercase text-slate-400">Options</label><button onClick={exportCurrentGrades} className="text-[9px] font-black text-green-600 hover:underline flex items-center gap-1"><FileSpreadsheet className="w-3 h-3" /> EXPORT CSV CLASSE</button></div>
          <div><label className="text-[10px] font-black uppercase text-slate-400 block mb-2 px-1">Candidat</label><select value={sId} onChange={e => setSId(e.target.value)} className="w-full p-4 bg-slate-50 border border-slate-200 rounded-2xl text-sm font-bold outline-none cursor-pointer hover:border-blue-300 transition-colors">{students.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}</select></div>
          
          <Button variant="secondary" onClick={exportStudentPDF} className="w-full gap-2 border-indigo-100 text-indigo-600 hover:bg-indigo-50"><FileText className="w-4 h-4" /> EXPORTER PDF ÉTUDIANT</Button>
          
          <div className="h-px bg-slate-100 mx-2" />

          <div><label className="text-[10px] font-black uppercase text-slate-400 block mb-2 px-1">Sujet Actuel</label><select value={eId} onChange={e => setEId(e.target.value)} className="w-full p-4 bg-slate-50 border border-slate-200 rounded-2xl text-sm font-bold outline-none cursor-pointer hover:border-blue-300 transition-colors">{exercises.map(e => <option key={e.id} value={e.id}>{e.title}</option>)}</select></div>
          
          <div className="flex-1 overflow-y-auto space-y-3">
             <div className="flex justify-between items-center"><label className="text-[10px] font-black uppercase text-slate-400">Pages ({sub?.imageUrls?.length || 0})</label>{sub?.imageUrls?.length ? <button onClick={removeAll} className="text-[9px] font-black text-red-500 hover:underline">TOUT VIDER</button> : null}</div>
             <div className="grid grid-cols-2 gap-2">
                {sub?.imageUrls?.map((u, i) => (
                  <div key={i} className={`relative aspect-[3/4] rounded-xl border-2 overflow-hidden cursor-pointer transition-all ${activeImageIdx === i ? 'border-blue-500 ring-4 ring-blue-50' : 'border-slate-100 hover:border-slate-300'}`} onClick={() => setActiveImageIdx(i)}><img src={u} className="w-full h-full object-cover" /><button onClick={e => { e.stopPropagation(); removeOne(i); }} className="absolute top-1 right-1 bg-white p-1 rounded-lg text-red-500 shadow-sm hover:bg-red-50 transition-colors"><X className="w-3.5 h-3.5" /></button></div>
                ))}
                <button onClick={() => fileRef.current?.click()} className="aspect-[3/4] rounded-xl border-2 border-dashed border-slate-200 flex flex-col items-center justify-center text-slate-300 hover:bg-slate-50 hover:border-blue-200 transition-all"><Upload className="w-5 h-5 mb-1" /><span className="text-[8px] font-black uppercase">AJOUTER</span></button>
             </div>
          </div>
          <div className="mt-auto pt-4 border-t"><Button variant="gradient" className="w-full py-4 rounded-2xl shadow-xl font-black uppercase tracking-wider" isLoading={isProcessing} disabled={!sub?.imageUrls?.length} onClick={async () => {
             setIsProcessing(true); try { const r = await gradeExercise(selectedEx!, sub!.imageUrls); setSubmissions((prev: Submission[]) => prev.map(s => (s.studentId === sId && s.exerciseId === eId) ? { ...s, results: r, status: 'graded' as const } : s)); } 
             catch (err: any) { alert(err.message || "Echec."); } finally { setIsProcessing(false); }
          }}><Sparkles className="w-4 h-4 mr-2" /> CORRIGER COPIE</Button></div>
          <input type="file" ref={fileRef} className="hidden" accept="image/*" multiple onChange={async e => {
             const files = e.target.files; if (!files) return;
             const urls: string[] = [];
             for (let i=0; i<files.length; i++) { const b = await new Promise<string>(r => { const f = new FileReader(); f.onloadend = () => r(f.result as string); f.readAsDataURL(files[i]); }); const compressed = await compressImage(b); urls.push(compressed); }
             setSubmissions((prev: Submission[]) => {
                const idx = prev.findIndex(s => s.studentId === sId && s.exerciseId === eId);
                if (idx >= 0) { const c = [...prev]; c[idx] = { ...c[idx], imageUrls: [...c[idx].imageUrls, ...urls], status: 'pending', results: {} }; return c; }
                return [...prev, { id: crypto.randomUUID(), studentId: sId, exerciseId: eId, imageUrls: urls, results: {}, status: 'pending' }];
             });
             e.target.value = '';
          }} />
       </div>

       <div className="flex-1 bg-slate-900 rounded-[2.5rem] border border-slate-300 flex flex-col lg:flex-row overflow-hidden shadow-2xl relative">
          <div className="flex-1 relative flex items-center justify-center p-4">
             {sub?.imageUrls?.length && sub.imageUrls[activeImageIdx] ? ( <img src={sub.imageUrls[activeImageIdx]} className="max-h-full max-w-full object-contain rounded shadow-2xl border border-white/5" /> ) : (
               <div className="text-slate-600 flex flex-col items-center gap-3 opacity-20"><ImageIcon className="w-16 h-16" /><p className="text-xs font-black uppercase tracking-widest">Aucune page</p></div>
             )}
             {isProcessing && <div className="absolute inset-0 bg-slate-950/80 backdrop-blur-md flex flex-col items-center justify-center text-white z-10 animate-in fade-in"><Brain className="w-14 h-14 mb-4 animate-pulse text-blue-400" /><p className="font-black uppercase text-xs tracking-[0.2em] text-center px-8">Analyse des réponses manuscrites...</p></div>}
          </div>
          <div className="w-full lg:w-96 bg-white border-l border-slate-200 p-8 overflow-y-auto">
             <div className="flex justify-between items-center mb-8 border-b pb-4"><h4 className="text-[10px] font-black uppercase text-slate-400 tracking-widest flex items-center gap-2">Correction {sub?.status === 'graded' && <CheckCircle className="w-4 h-4 text-green-500" />}</h4></div>
             {sub && sub.status === 'graded' ? (
                <div className="space-y-6 animate-in slide-in-from-right-4">
                   <div className="p-6 bg-gradient-to-br from-blue-600 to-indigo-600 rounded-3xl text-white shadow-xl shadow-blue-200/50">
                     <p className="text-[10px] font-black uppercase opacity-60">Note de l'exercice</p>
                     <div className="flex items-baseline gap-1 mt-1"><span className="text-4xl font-black">{(Object.values(sub.results) as GradingResult[]).reduce((a: number, r: GradingResult) => a + (r.score || 0), 0).toFixed(1)}</span><span className="text-sm opacity-60">/ {selectedEx?.questions.reduce((a: number, q: Question) => a + q.maxPoints, 0)}</span></div>
                   </div>
                   <div className="space-y-4">
                      {selectedEx?.questions.map(q => {
                         const res = sub.results[q.id] as GradingResult | undefined; const isEditing = editResultId === q.id;
                         return res ? (
                           <div key={q.id} className={`bg-slate-50 p-4 rounded-2xl border transition-all hover:bg-white ${isEditing ? 'border-indigo-400 ring-2 ring-indigo-50 shadow-lg' : 'border-slate-100 shadow-sm'}`}>
                              <div className="flex justify-between items-start mb-2"><span className="text-[9px] font-black text-slate-400 uppercase">Q {q.number}</span>
                                <div className="flex items-center gap-2">
                                  {isEditing ? ( <button onClick={() => handleManualFinalize(q.id)} className="p-1.5 bg-green-500 text-white rounded-lg"><Check className="w-3.5 h-3.5" /></button> ) : (
                                    <button onClick={() => { setEditResultId(q.id); setEditScore(res.score); setEditFeedback(res.feedback); setEditTranscription(res.transcription); }} className="p-1.5 text-slate-300 hover:text-indigo-600 rounded-lg"><Edit2 className="w-3.5 h-3.5" /></button>
                                  )}
                                  <div className="flex flex-col items-end">
                                    {isEditing ? ( <div className="flex items-center gap-1 bg-white border border-indigo-200 rounded px-2 py-0.5"><input type="number" step="0.25" max={q.maxPoints} min="0" className="w-12 text-center text-[10px] font-black text-indigo-700" value={editScore} onChange={e => setEditScore(parseFloat(e.target.value) || 0)} /></div> ) : (
                                      <span className={`text-[9px] font-black px-2 py-1 rounded-lg ${res.score >= q.maxPoints * 0.5 ? 'bg-green-100 text-green-700' : 'bg-red-100 text-red-700'}`}>{res.score} / {q.maxPoints} pts</span>
                                    )}
                                  </div>
                                </div>
                              </div>
                              <p className="text-[11px] font-bold text-slate-700 mb-2 leading-tight">{q.text}</p>
                              {isEditing ? (
                                <div className="space-y-2 mt-2">
                                  <textarea className="w-full bg-white p-3 rounded-xl border border-indigo-200 italic text-[10px] min-h-[50px]" value={editTranscription} onChange={e => setEditTranscription(e.target.value)} />
                                  <textarea className="w-full text-[10px] bg-white p-3 rounded-lg border border-indigo-200 min-h-[70px]" value={editFeedback} onChange={e => setEditFeedback(e.target.value)} />
                                </div>
                              ) : (
                                <>
                                  {res.transcription && <div className="bg-white p-3 rounded-xl border border-slate-200 mb-2 italic text-[10px] text-slate-500 shadow-inner leading-relaxed overflow-hidden">"{res.transcription}"</div>}
                                  <p className="text-[10px] text-slate-500 font-medium leading-relaxed bg-blue-50/50 p-2.5 rounded-lg border border-blue-50 mt-1"><Info className="inline w-3 h-3 mr-1 text-blue-400" />{res.feedback}</p>
                                </>
                              )}
                           </div>
                         ) : null;
                      })}
                   </div>
                </div>
             ) : <div className="text-center py-24 text-slate-200"><FileText className="w-12 h-12 mx-auto mb-4 opacity-20" /><p className="text-[10px] font-black uppercase tracking-[0.2em]">Sélectionnez un candidat</p></div>}
          </div>
       </div>
    </div>
  );
};

export default App;
