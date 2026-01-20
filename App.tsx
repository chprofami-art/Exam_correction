import React, { useState, useRef, useEffect } from 'react';
import { 
  Plus, 
  Trash2, 
  Users, 
  BookOpen, 
  CheckCircle, 
  Upload, 
  Camera, 
  BarChart3,
  Brain,
  LayoutDashboard,
  GraduationCap,
  PenTool,
  Sparkles,
  Search,
  LogOut,
  ChevronRight,
  FileText,
  List,
  Wand2,
  ListChecks,
  Settings,
  ArrowLeft,
  Save,
  X,
  FileCheck,
  Zap,
  Download,
  FileSpreadsheet,
  Edit,
  PenBox,
  HardDriveDownload,
  HardDriveUpload,
  Database,
  RotateCcw,
  FolderOpen
} from 'lucide-react';
import { Button } from './components/Button';
import { Input } from './components/Input';
import { AppView, Question, QuestionType, Student, Submission, Exercise } from './types';
import { gradeExercise, parseExamContent, solveQuestion, solveAllQuestions } from './services/geminiService';

// --- Utils ---

// Helper to download CSV
const downloadCSV = (content: string, filename: string) => {
  const blob = new Blob(["\uFEFF" + content], { type: 'text/csv;charset=utf-8;' }); // Add BOM for Excel utf-8
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.setAttribute('download', filename);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
};

// Helper to download JSON (Project Backup)
const downloadJSON = (data: object, filename: string) => {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.setAttribute('download', filename);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
};

// --- Sub-components ---

// 1. Exam Editor Component
const ExamEditor = ({ 
  exercises, 
  setExercises 
}: { 
  exercises: Exercise[], 
  setExercises: React.Dispatch<React.SetStateAction<Exercise[]>> 
}) => {
  const [mode, setMode] = useState<'list' | 'create'>('list');
  
  // -- Create/Edit Mode State --
  const [editingId, setEditingId] = useState<string | null>(null); // Track if we are editing an existing exercise
  const [exerciseTitle, setExerciseTitle] = useState('');
  const [stagedQuestions, setStagedQuestions] = useState<Question[]>([]);
  const [selectedType, setSelectedType] = useState<QuestionType>(QuestionType.MULTIPLE_CHOICE);
  const [defaultPoints, setDefaultPoints] = useState(2);
  const [penalty, setPenalty] = useState(0.5);
  const [bulkText, setBulkText] = useState('');
  const [isParsing, setIsParsing] = useState(false);
  const [solvingId, setSolvingId] = useState<string | null>(null);
  const [isBatchSolving, setIsBatchSolving] = useState(false);

  // Load draft from local storage on mount
  useEffect(() => {
    if (mode === 'create') {
        const savedDraft = localStorage.getItem('exam_draft');
        if (savedDraft) {
            try {
                const draft = JSON.parse(savedDraft);
                setExerciseTitle(draft.title || '');
                setStagedQuestions(draft.questions || []);
                setBulkText(draft.bulkText || '');
                setEditingId(draft.editingId || null); // Restore editing session
            } catch (e) {
                console.error("Error loading draft", e);
            }
        }
    }
  }, [mode]);

  // Save draft on change
  useEffect(() => {
    if (mode === 'create') {
        const draft = {
            title: exerciseTitle,
            questions: stagedQuestions,
            bulkText: bulkText,
            editingId: editingId // Persist the ID being edited
        };
        localStorage.setItem('exam_draft', JSON.stringify(draft));
    }
  }, [exerciseTitle, stagedQuestions, bulkText, editingId, mode]);

  const resetCreateForm = () => {
    setExerciseTitle('');
    setStagedQuestions([]);
    setBulkText('');
    setEditingId(null);
    setSelectedType(QuestionType.MULTIPLE_CHOICE);
    setDefaultPoints(2);
    localStorage.removeItem('exam_draft'); // Clear draft
  };

  const handleEditExercise = (ex: Exercise) => {
    setEditingId(ex.id);
    setExerciseTitle(ex.title);
    setStagedQuestions(ex.questions);
    setMode('create');
    // Note: We don't restore bulkText as it's a generator tool, not the source of truth
  };

  const handleParse = async () => {
    if (!bulkText.trim()) return;
    
    setIsParsing(true);
    try {
      const extractedQuestions = await parseExamContent(
        bulkText, 
        selectedType, 
        defaultPoints, 
        selectedType === QuestionType.MULTIPLE_CHOICE ? penalty : 0
      );
      
      const startNumber = stagedQuestions.length + 1;
      
      const reindexedQuestions = extractedQuestions.map((q, i) => ({
        ...q,
        number: `${startNumber + i}`
      }));

      setStagedQuestions([...stagedQuestions, ...reindexedQuestions]);
      setBulkText(''); 
    } catch (error) {
      alert("Erreur lors de l'analyse du texte. Veuillez vérifier le format.");
    } finally {
      setIsParsing(false);
    }
  };

  const handleSolveQuestion = async (question: Question) => {
    setSolvingId(question.id);
    try {
      const answer = await solveQuestion(question);
      if (answer) {
        updateStagedQuestion(question.id, { correctAnswer: answer });
      }
    } catch (e) {
      console.error(e);
    } finally {
      setSolvingId(null);
    }
  };

  const handleSolveAll = async () => {
    if (stagedQuestions.length === 0) return;
    setIsBatchSolving(true);
    try {
        const answersMap = await solveAllQuestions(stagedQuestions);
        // Apply answers
        setStagedQuestions(prev => prev.map(q => {
            if (answersMap[q.id]) {
                return { ...q, correctAnswer: answersMap[q.id] };
            }
            return q;
        }));
    } catch (e) {
        alert("Erreur lors de la résolution globale.");
    } finally {
        setIsBatchSolving(false);
    }
  };

  const addManualQuestion = () => {
    const startNumber = stagedQuestions.length + 1;
    const newQ: Question = {
      id: crypto.randomUUID(),
      number: `${startNumber}`,
      text: '',
      type: selectedType,
      maxPoints: defaultPoints,
      penalty: selectedType === QuestionType.MULTIPLE_CHOICE ? penalty : undefined,
      correctAnswer: '',
      options: selectedType === QuestionType.MULTIPLE_CHOICE ? ['', '', '', ''] : undefined
    };
    setStagedQuestions([...stagedQuestions, newQ]);
  };

  const updateStagedQuestion = (id: string, updates: Partial<Question>) => {
    setStagedQuestions(stagedQuestions.map(q => q.id === id ? { ...q, ...updates } : q));
  };

  const removeStagedQuestion = (id: string) => {
    setStagedQuestions(stagedQuestions.filter(q => q.id !== id));
  };

  const saveExercise = () => {
    if (!exerciseTitle.trim()) {
        alert("Veuillez donner un titre à l'exercice.");
        return;
    }

    if (editingId) {
        // Update existing
        setExercises(prev => prev.map(ex => {
            if (ex.id === editingId) {
                return {
                    ...ex,
                    title: exerciseTitle,
                    questions: stagedQuestions,
                    // We keep original createdAt
                };
            }
            return ex;
        }));
    } else {
        // Create new
        const newExercise: Exercise = {
            id: crypto.randomUUID(),
            title: exerciseTitle,
            createdAt: new Date(),
            questions: stagedQuestions
        };
        setExercises([...exercises, newExercise]);
    }

    resetCreateForm(); // Clears draft too
    setMode('list');
  };

  const deleteExercise = (id: string) => {
    if(confirm('Supprimer cet exercice et toutes ses questions ?')) {
        setExercises(exercises.filter(e => e.id !== id));
    }
  };

  // --- RENDER: LIST VIEW ---
  if (mode === 'list') {
    return (
      <div className="space-y-6 max-w-5xl mx-auto pb-12 animate-fade-in">
        <div className="flex justify-between items-center">
          <div>
            <h2 className="text-2xl font-bold text-gray-800">Banque d'Exercices</h2>
            <p className="text-gray-500 text-sm">Gérez vos évaluations complètes.</p>
          </div>
          <Button onClick={() => setMode('create')} variant="gradient" className="gap-2">
            <Plus className="w-5 h-5" /> Créer un Examen
          </Button>
        </div>

        {exercises.length === 0 ? (
          <div className="text-center py-20 bg-white rounded-2xl border-2 border-dashed border-gray-200">
            <div className="bg-blue-50 w-16 h-16 rounded-full flex items-center justify-center mx-auto mb-4">
               <FileCheck className="w-8 h-8 text-blue-500" />
            </div>
            <h3 className="text-lg font-medium text-gray-900">Aucun exercice créé</h3>
            <p className="text-gray-500 mt-1 mb-6">Commencez par créer votre premier sujet d'examen.</p>
            <Button onClick={() => setMode('create')} variant="secondary">Créer maintenant</Button>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
             {exercises.map((ex) => (
                <div key={ex.id} className="bg-white p-6 rounded-2xl shadow-sm border border-gray-100 hover:shadow-md transition-all group flex flex-col justify-between h-full">
                   <div>
                       <div className="flex items-start justify-between mb-4">
                           <div className="w-12 h-12 bg-indigo-50 rounded-xl flex items-center justify-center text-indigo-600">
                                <BookOpen className="w-6 h-6" />
                           </div>
                           <div className="flex gap-1">
                             <button 
                               onClick={() => handleEditExercise(ex)} 
                               className="text-gray-300 hover:text-blue-500 p-2 hover:bg-blue-50 rounded-full transition-colors"
                               title="Modifier"
                             >
                                <Edit className="w-4 h-4" />
                             </button>
                             <button 
                               onClick={() => deleteExercise(ex.id)} 
                               className="text-gray-300 hover:text-red-500 p-2 hover:bg-red-50 rounded-full transition-colors"
                               title="Supprimer"
                             >
                                <Trash2 className="w-4 h-4" />
                             </button>
                           </div>
                       </div>
                       <h3 className="font-bold text-gray-800 text-lg mb-2 line-clamp-2">{ex.title}</h3>
                       <div className="flex flex-wrap gap-2 mb-4">
                           <span className="text-xs bg-gray-100 text-gray-600 px-2 py-1 rounded-md font-medium">
                               {ex.questions.length} Questions
                           </span>
                           <span className="text-xs bg-blue-50 text-blue-600 px-2 py-1 rounded-md font-medium">
                               {ex.questions.reduce((acc, q) => acc + q.maxPoints, 0)} Pts Total
                           </span>
                       </div>
                   </div>
                   <div className="pt-4 border-t border-gray-50">
                       <p className="text-xs text-gray-400">Créé le {new Date(ex.createdAt).toLocaleDateString()}</p>
                   </div>
                </div>
             ))}
          </div>
        )}
      </div>
    );
  }

  // --- RENDER: CREATE VIEW ---
  return (
    <div className="space-y-8 max-w-5xl mx-auto pb-12 animate-fade-in">
      <div className="flex items-center gap-4 mb-2">
         <button onClick={() => { setMode('list'); resetCreateForm(); }} className="p-2 hover:bg-white rounded-full transition-colors text-gray-500 hover:text-gray-900">
           <ArrowLeft className="w-6 h-6" />
         </button>
         <div>
          <h2 className="text-2xl font-bold text-gray-800">{editingId ? 'Modifier l\'Examen' : 'Nouvel Examen'}</h2>
          <p className="text-gray-500 text-sm">{editingId ? 'Mettez à jour les questions ou le barème.' : 'Étape 1 : Structurez les questions.'}</p>
        </div>
      </div>

      <div className="bg-white p-6 rounded-2xl shadow-sm border border-gray-200">
         <Input 
            label="Titre de l'exercice / Examen" 
            placeholder="Ex: Contrôle de Biologie - Chapitre 3" 
            value={exerciseTitle}
            onChange={(e) => setExerciseTitle(e.target.value)}
            className="text-lg font-medium"
         />
      </div>

      {/* 1. Selection & Configuration Section */}
      <div className="bg-slate-900 rounded-2xl p-6 md:p-8 text-white shadow-xl relative overflow-hidden">
        {/* Background decorative elements */}
        <div className="absolute top-0 right-0 w-64 h-64 bg-blue-500/10 rounded-full blur-3xl -mr-16 -mt-16 pointer-events-none"></div>
        
        <div className="flex justify-between items-center mb-4">
           <h3 className="text-sm font-semibold text-gray-400 uppercase tracking-wider">Type de question à ajouter</h3>
        </div>
        
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6 mb-8">
           {/* Card MCQ */}
           <button 
             onClick={() => setSelectedType(QuestionType.MULTIPLE_CHOICE)}
             className={`relative p-6 rounded-xl border-2 transition-all duration-200 flex flex-col items-center justify-center gap-3 h-32 group ${
               selectedType === QuestionType.MULTIPLE_CHOICE 
               ? 'bg-blue-600/20 border-blue-500 shadow-[0_0_20px_rgba(59,130,246,0.3)]' 
               : 'bg-slate-800/50 border-slate-700 hover:bg-slate-800 hover:border-slate-600'
             }`}
           >
             <ListChecks className={`w-8 h-8 ${selectedType === QuestionType.MULTIPLE_CHOICE ? 'text-blue-400' : 'text-gray-400'}`} />
             <div className="text-center">
               <span className={`block font-bold ${selectedType === QuestionType.MULTIPLE_CHOICE ? 'text-white' : 'text-gray-300'}`}>
                 QCM (Choix Multiples)
               </span>
               <span className="text-xs text-gray-500">Avec options A, B, C...</span>
             </div>
             {selectedType === QuestionType.MULTIPLE_CHOICE && (
               <div className="absolute top-3 right-3 w-3 h-3 bg-blue-500 rounded-full shadow-[0_0_8px_rgba(59,130,246,0.8)]"></div>
             )}
           </button>

           {/* Card Written */}
           <button 
             onClick={() => setSelectedType(QuestionType.SHORT_ANSWER)}
             className={`relative p-6 rounded-xl border-2 transition-all duration-200 flex flex-col items-center justify-center gap-3 h-32 group ${
               selectedType !== QuestionType.MULTIPLE_CHOICE 
               ? 'bg-blue-600/20 border-blue-500 shadow-[0_0_20px_rgba(59,130,246,0.3)]' 
               : 'bg-slate-800/50 border-slate-700 hover:bg-slate-800 hover:border-slate-600'
             }`}
           >
             <FileText className={`w-8 h-8 ${selectedType !== QuestionType.MULTIPLE_CHOICE ? 'text-blue-400' : 'text-gray-400'}`} />
             <div className="text-center">
               <span className={`block font-bold ${selectedType !== QuestionType.MULTIPLE_CHOICE ? 'text-white' : 'text-gray-300'}`}>
                 Réponses Rédigées
               </span>
               <span className="text-xs text-gray-500">Texte libre</span>
             </div>
              {selectedType !== QuestionType.MULTIPLE_CHOICE && (
               <div className="absolute top-3 right-3 w-3 h-3 bg-blue-500 rounded-full shadow-[0_0_8px_rgba(59,130,246,0.8)]"></div>
             )}
           </button>
        </div>

        <h3 className="text-sm font-semibold text-gray-400 uppercase tracking-wider mb-4 flex items-center gap-2">
          <Settings className="w-4 h-4" /> Paramètres par défaut
        </h3>
        
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          <div className="bg-slate-800/50 p-4 rounded-xl border border-slate-700">
             <label className="text-xs text-gray-400 mb-1 block">Points par Question</label>
             <input 
               type="number" 
               value={defaultPoints}
               onChange={(e) => setDefaultPoints(Number(e.target.value))}
               className="w-full bg-slate-900 border border-slate-600 rounded-lg px-3 py-2 text-white focus:border-blue-500 outline-none transition-colors"
             />
          </div>
          {selectedType === QuestionType.MULTIPLE_CHOICE && (
            <div className="bg-slate-800/50 p-4 rounded-xl border border-slate-700">
              <label className="text-xs text-gray-400 mb-1 block">Pénalité (Mauvaise réponse)</label>
              <input 
                type="number" 
                step="0.25"
                value={penalty}
                onChange={(e) => setPenalty(Number(e.target.value))}
                className="w-full bg-slate-900 border border-slate-600 rounded-lg px-3 py-2 text-white focus:border-blue-500 outline-none transition-colors"
              />
            </div>
          )}
        </div>
      </div>

      {/* 2. Paste Area */}
      <div className="bg-white rounded-2xl p-6 md:p-8 shadow-sm border border-gray-200">
        <div className="flex justify-between items-center mb-4">
          <h3 className="text-lg font-bold text-gray-800 flex items-center gap-2">
            <BookOpen className="w-5 h-5 text-indigo-600" />
            Contenu de l'exercice (Texte)
          </h3>
          <span className="text-xs px-2 py-1 bg-indigo-50 text-indigo-600 rounded font-medium border border-indigo-100">IA Parser</span>
        </div>
        
        <p className="text-gray-500 text-sm mb-4">
          Collez le texte brut de votre examen ici. L'IA détectera automatiquement les questions, les options (pour les QCM) et le barème.
        </p>

        <div className="relative">
          <textarea 
            className="w-full h-48 p-4 bg-slate-50 border border-gray-200 rounded-xl focus:bg-white focus:ring-2 focus:ring-blue-500 focus:border-transparent outline-none transition-all resize-y text-sm font-mono leading-relaxed"
            placeholder={selectedType === QuestionType.MULTIPLE_CHOICE 
              ? "1. Quelle est la capitale de la France ?\nA) Londres\nB) Paris\nC) Berlin\nRéponse: B\n\n2. ..." 
              : "1. Expliquez le principe de la thermodynamique..."}
            value={bulkText}
            onChange={(e) => setBulkText(e.target.value)}
          />
          <div className="absolute bottom-4 right-4">
             <Button 
               onClick={handleParse} 
               disabled={!bulkText.trim()} 
               isLoading={isParsing}
               variant="gradient"
               className="shadow-lg shadow-indigo-200"
             >
               <Wand2 className="w-4 h-4 mr-2" />
               Analyser et Extraire
             </Button>
          </div>
        </div>
      </div>

      {/* 3. Staging Area (Preview) */}
      <div className="border-t-2 border-dashed border-gray-200 pt-8">
        <div className="flex justify-between items-center mb-6">
           <div className="flex items-center gap-3">
             <div className="bg-blue-100 text-blue-700 p-2 rounded-lg">
                <List className="w-5 h-5" />
             </div>
             <div>
                <h3 className="text-xl font-bold text-gray-800">Aperçu de l'exercice</h3>
                <p className="text-sm text-gray-500">{stagedQuestions.length} question(s) détectée(s)</p>
             </div>
           </div>
           
           <div className="flex gap-2">
               <Button 
                  onClick={handleSolveAll} 
                  variant="gradient" 
                  disabled={stagedQuestions.length === 0}
                  isLoading={isBatchSolving}
                  className="from-purple-600 to-pink-600 shadow-purple-200"
               >
                  <Sparkles className="w-4 h-4 mr-2" />
                  Générer Corrigés (IA)
               </Button>
               <Button onClick={addManualQuestion} variant="secondary" className="gap-2">
                 <Plus className="w-4 h-4" /> Ajouter
               </Button>
           </div>
        </div>

        {stagedQuestions.length === 0 ? (
           <div className="text-center py-12 bg-gray-50 rounded-xl border border-gray-100">
              <p className="text-gray-400 text-sm">Aucune question générée pour le moment.</p>
           </div>
        ) : (
          <div className="space-y-4 mb-8">
            {stagedQuestions.map((q, idx) => (
              <div key={q.id} className="bg-white rounded-2xl shadow-sm border border-gray-100 p-6 transition-all hover:shadow-md group animate-slide-up">
                <div className="flex justify-between items-start mb-4">
                  <div className="flex items-center gap-3">
                    <span className="w-8 h-8 rounded-full bg-slate-800 text-white flex items-center justify-center font-bold text-sm">
                      {idx + 1}
                    </span>
                    <span className={`text-xs font-bold px-2.5 py-1 rounded-lg uppercase tracking-wide ${
                      q.type === QuestionType.MULTIPLE_CHOICE ? 'bg-blue-100 text-blue-700' : 'bg-purple-100 text-purple-700'
                    }`}>
                      {q.type}
                    </span>
                    <span className="text-gray-400 text-xs font-mono bg-gray-50 px-2 py-0.5 rounded">
                      {q.maxPoints} pts
                      {q.penalty ? ` / -${q.penalty}` : ''}
                    </span>
                  </div>
                  <button onClick={() => removeStagedQuestion(q.id)} className="text-gray-300 hover:text-red-500 transition-colors p-2 hover:bg-red-50 rounded-full opacity-0 group-hover:opacity-100">
                    <X className="w-5 h-5" />
                  </button>
                </div>

                <div className="grid gap-4">
                  <textarea 
                    className="w-full p-2 bg-transparent border-b border-gray-200 focus:border-blue-500 outline-none transition-colors resize-none font-medium text-gray-800"
                    value={q.text} 
                    onChange={(e) => updateStagedQuestion(q.id, { text: e.target.value })}
                    placeholder="Énoncé..."
                  />

                  {q.type === QuestionType.MULTIPLE_CHOICE && q.options && (
                    <div className="ml-10 grid gap-2">
                      {q.options.map((opt, optIdx) => {
                        const letter = opt.trim().charAt(0).toUpperCase(); // Simple heuristic for display if options have text
                        const displayLetter = opt.match(/^[A-Z]\)/) ? opt.substring(0,1) : String.fromCharCode(65 + optIdx);
                        
                        return (
                          <div key={optIdx} className="flex items-center gap-3 group/opt">
                            <div className={`w-6 h-6 rounded-full border flex items-center justify-center text-xs font-bold transition-colors ${
                              q.correctAnswer.includes(displayLetter) || q.correctAnswer === opt 
                              ? 'bg-green-500 text-white border-green-500' 
                              : 'bg-white text-gray-400 border-gray-200'
                            }`}>
                              {displayLetter}
                            </div>
                            <input 
                              className="flex-1 px-3 py-2 border border-gray-100 rounded-lg text-sm focus:border-blue-400 outline-none bg-gray-50"
                              value={opt}
                              onChange={(e) => {
                                const newOpts = [...(q.options || [])];
                                newOpts[optIdx] = e.target.value;
                                updateStagedQuestion(q.id, { options: newOpts });
                              }}
                            />
                            <input 
                              type="radio"
                              name={`correct-${q.id}`}
                              checked={q.correctAnswer === opt || q.correctAnswer.includes(displayLetter)}
                              onChange={() => updateStagedQuestion(q.id, { correctAnswer: opt })}
                              className="opacity-20 group-hover/opt:opacity-100 cursor-pointer"
                              title="Marquer comme correct"
                            />
                          </div>
                        );
                      })}
                    </div>
                  )}
                  
                  <div className="ml-10 mt-2">
                      <label className="text-[10px] font-bold text-gray-400 uppercase mb-1 flex items-center justify-between">
                         <span>Corrigé type (pour l'IA)</span>
                         <button 
                           onClick={() => handleSolveQuestion(q)}
                           disabled={solvingId === q.id}
                           className="flex items-center gap-1 text-blue-600 hover:text-blue-700 transition-colors bg-blue-50 px-2 py-0.5 rounded cursor-pointer disabled:opacity-50"
                         >
                           {solvingId === q.id ? (
                             <span className="animate-spin text-xs">...</span>
                           ) : (
                             <>
                               <Brain className="w-3 h-3" />
                               <span>Résoudre indiv.</span>
                             </>
                           )}
                         </button>
                      </label>
                      <input 
                        className="w-full px-3 py-2 border border-gray-200 rounded-lg text-sm focus:border-blue-400 outline-none bg-white transition-colors text-green-700 font-medium"
                        value={q.correctAnswer}
                        onChange={(e) => updateStagedQuestion(q.id, { correctAnswer: e.target.value })}
                        placeholder="Réponse correcte..."
                      />
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}

        {/* Action Footer */}
        <div className="sticky bottom-4 z-10">
          <div className="bg-slate-900 text-white p-4 rounded-xl shadow-2xl flex justify-between items-center max-w-2xl mx-auto">
             <div className="pl-2">
               <span className="block font-bold">Total</span>
               <span className="text-xs text-gray-400">{stagedQuestions.length} questions</span>
             </div>
             <div className="flex gap-3">
               <Button onClick={() => {setMode('list'); resetCreateForm();}} variant="ghost" className="text-gray-300 hover:text-white hover:bg-slate-800">
                  Annuler
               </Button>
               <Button 
                 onClick={saveExercise} 
                 variant="primary" 
                 disabled={stagedQuestions.length === 0}
                 className="bg-blue-500 hover:bg-blue-600 shadow-lg shadow-blue-500/30 border-0"
               >
                  <Save className="w-4 h-4 mr-2" />
                  {editingId ? 'Mettre à jour' : 'Sauvegarder l\'Exercice'}
               </Button>
             </div>
          </div>
        </div>
      </div>
    </div>
  );
};

// 2. Student Manager Component (Unchanged logic, just keeping it here)
const StudentManager = ({ 
  students, 
  setStudents 
}: { 
  students: Student[], 
  setStudents: React.Dispatch<React.SetStateAction<Student[]>> 
}) => {
    // ... same content as before ...
  const [name, setName] = useState('');
  const [activeTab, setActiveTab] = useState<'single' | 'bulk'>('single');
  const [bulkList, setBulkList] = useState('');

  const addStudent = (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    setStudents([...students, { id: crypto.randomUUID(), name: name.trim() }]);
    setName('');
  };

  const handleBulkImport = () => {
    if (!bulkList.trim()) return;
    const names = bulkList.split(/\n|,/);
    const newStudents = names.map(n => n.trim()).filter(n => n.length > 0).map(n => ({ id: crypto.randomUUID(), name: n }));
    setStudents(prev => [...prev, ...newStudents]);
    setBulkList('');
    setActiveTab('single');
  };

  const removeStudent = (id: string) => {
    setStudents(students.filter(s => s.id !== id));
  };
  
  const clearAll = () => {
    if(confirm('Tout supprimer ?')) setStudents([]);
  }

  return (
    <div className="max-w-3xl mx-auto space-y-6 pb-12">
      {/* ... keeping UI simple for brevity in response, logic is identical to prev version ... */}
      <div className="flex justify-between items-center">
        <h2 className="text-2xl font-bold text-gray-800">Gestion des Étudiants</h2>
        {students.length > 0 && <button onClick={clearAll} className="text-red-500 text-sm flex items-center gap-1"><Trash2 className="w-4 h-4" /> Tout supprimer</button>}
      </div>
      <div className="bg-white rounded-2xl shadow-sm border border-gray-100 overflow-hidden">
         <div className="flex border-b border-gray-100">
            <button onClick={() => setActiveTab('single')} className={`flex-1 py-4 text-sm font-medium ${activeTab === 'single' ? 'text-blue-600 border-b-2 border-blue-600' : 'text-gray-500'}`}>Ajout Manuel</button>
            <button onClick={() => setActiveTab('bulk')} className={`flex-1 py-4 text-sm font-medium ${activeTab === 'bulk' ? 'text-blue-600 border-b-2 border-blue-600' : 'text-gray-500'}`}>Import en masse</button>
        </div>
        <div className="p-8 border-b border-gray-100 bg-white">
          {activeTab === 'single' ? (
            <form onSubmit={addStudent} className="flex gap-4 items-end">
                <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Ex: Jean Dupont" className="flex-1 bg-white" />
                <Button type="submit" variant="gradient">Ajouter</Button>
            </form>
          ) : (
             <div className="space-y-4">
                <textarea className="w-full px-4 py-3 border border-gray-200 rounded-xl bg-gray-50 min-h-[150px] text-sm" placeholder="Liste noms..." value={bulkList} onChange={(e) => setBulkList(e.target.value)} />
                <Button onClick={handleBulkImport} variant="gradient" className="w-full" disabled={!bulkList.trim()}>Importer</Button>
             </div>
          )}
        </div>
        <ul className="divide-y divide-gray-100 max-h-[400px] overflow-y-auto">
            {students.map(s => (
                <li key={s.id} className="p-4 px-6 flex justify-between items-center hover:bg-gray-50">
                    <span className="font-medium text-gray-800">{s.name}</span>
                    <button onClick={() => removeStudent(s.id)} className="text-gray-300 hover:text-red-500"><Trash2 className="w-5 h-5" /></button>
                </li>
            ))}
        </ul>
      </div>
    </div>
  );
};

// 3. Grading Session Component (Updated for Single File Grading)
const GradingSession = ({
  exercises,
  students,
  submissions,
  setSubmissions
}: {
  exercises: Exercise[],
  students: Student[],
  submissions: Submission[],
  setSubmissions: React.Dispatch<React.SetStateAction<Submission[]>>
}) => {
  const [selectedStudentId, setSelectedStudentId] = useState<string>(students[0]?.id || '');
  const [selectedExerciseId, setSelectedExerciseId] = useState<string>(exercises[0]?.id || '');
  const [isProcessing, setIsProcessing] = useState(false);
  const [autoCorrect, setAutoCorrect] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const currentSubmission = submissions.find(
    s => s.studentId === selectedStudentId && s.exerciseId === selectedExerciseId
  );

  const selectedExercise = exercises.find(e => e.id === selectedExerciseId);

  // Trigger auto-correction if enabled and a pending image is present
  useEffect(() => {
    if (autoCorrect && currentSubmission?.imageUrl && currentSubmission.status === 'pending' && !isProcessing) {
      runFullGrading(currentSubmission.imageUrl);
    }
  }, [currentSubmission?.imageUrl, autoCorrect]);

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !selectedStudentId || !selectedExerciseId) return;

    const reader = new FileReader();
    reader.onloadend = () => {
      const base64 = reader.result as string;
      updateSubmission({ 
        imageUrl: base64, 
        status: 'pending' 
      });
      // The useEffect will catch this update and trigger grading if autoCorrect is true
    };
    reader.readAsDataURL(file);
    // CRITICAL FIX: Reset input value so onChange fires even if same file is selected for different student
    e.target.value = '';
  };

  const updateSubmission = (updates: Partial<Submission>) => {
    setSubmissions(prev => {
      const existingIdx = prev.findIndex(s => s.studentId === selectedStudentId && s.exerciseId === selectedExerciseId);
      if (existingIdx >= 0) {
        const newSubs = [...prev];
        newSubs[existingIdx] = { ...newSubs[existingIdx], ...updates };
        return newSubs;
      } else {
        return [...prev, {
          id: crypto.randomUUID(),
          studentId: selectedStudentId,
          exerciseId: selectedExerciseId,
          results: {},
          status: 'pending',
          ...updates
        } as Submission];
      }
    });
  };

  const runFullGrading = async (imageUrlOverride?: string) => {
    const imgUrl = imageUrlOverride || currentSubmission?.imageUrl;
    
    if (!selectedExercise || !imgUrl) {
        if(!autoCorrect) alert("Image manquante");
        return;
    }

    setIsProcessing(true);
    try {
      const resultsMap = await gradeExercise(
        selectedExercise,
        imgUrl
      );
      updateSubmission({ results: resultsMap, status: 'graded' });
    } catch (err) {
      console.error(err);
      if(!autoCorrect) alert("Erreur lors de la correction globale.");
    } finally {
      setIsProcessing(false);
    }
  };

  // --- Export Functions ---
  const handleExportScores = () => {
    if (!selectedExercise) return;
    
    const headers = ["ID Étudiant", "Nom", "Note Obtenue", "Note Maximum", "Statut"];
    const maxScore = selectedExercise.questions.reduce((acc, q) => acc + q.maxPoints, 0);

    const rows = students.map(student => {
        const sub = submissions.find(s => s.studentId === student.id && s.exerciseId === selectedExerciseId);
        const score = sub && sub.results ? Object.values(sub.results).reduce((acc, r) => acc + r.score, 0) : 0;
        const status = sub?.status === 'graded' ? 'Corrigé' : (sub?.imageUrl ? 'En attente' : 'Non rendu');
        return [student.id, student.name, score, maxScore, status].join(",");
    });

    const csvContent = [headers.join(","), ...rows].join("\n");
    downloadCSV(csvContent, `Notes_${selectedExercise.title.replace(/\s+/g, '_')}.csv`);
  };

  const handleExportResponses = () => {
    if (!selectedExercise) return;

    // Headers: Student Name, Q1, Q2, Q3...
    const questionHeaders = selectedExercise.questions.map(q => `Q${q.number} (${q.type === QuestionType.MULTIPLE_CHOICE ? 'QCM' : 'Txt'})`);
    const headers = ["Nom Étudiant", ...questionHeaders];

    const rows = students.map(student => {
        const sub = submissions.find(s => s.studentId === student.id && s.exerciseId === selectedExerciseId);
        
        const answers = selectedExercise.questions.map(q => {
            if (!sub?.results?.[q.id]) return "Non répondu";
            // For export, we prefer the transcribed text. If empty, maybe feedback?
            // Let's use transcription. Clean up newlines for CSV safety.
            let text = sub.results[q.id].transcription || "";
            text = text.replace(/"/g, '""'); // Escape quotes
            return `"${text}"`; // Wrap in quotes
        });

        return [`"${student.name}"`, ...answers].join(",");
    });

    const csvContent = [headers.join(","), ...rows].join("\n");
    downloadCSV(csvContent, `Reponses_${selectedExercise.title.replace(/\s+/g, '_')}.csv`);
  };

  if (students.length === 0 || exercises.length === 0) {
    return (
      <div className="h-full flex flex-col items-center justify-center text-center p-8">
        <BookOpen className="w-12 h-12 text-gray-300 mb-4" />
        <h3 className="text-xl font-bold text-gray-800">Données manquantes</h3>
        <p className="text-gray-500">Créez un examen et ajoutez des étudiants.</p>
      </div>
    );
  }

  // Calculate stats
  const totalScore = currentSubmission && currentSubmission.results 
    ? Object.values(currentSubmission.results).reduce((acc, r) => acc + r.score, 0)
    : 0;
  const maxScore = selectedExercise ? selectedExercise.questions.reduce((acc, q) => acc + q.maxPoints, 0) : 0;

  return (
    <div className="flex flex-col lg:flex-row h-[calc(100vh-140px)] gap-6">
      {/* Sidebar: Selection */}
      <div className="w-full lg:w-80 bg-white rounded-2xl shadow-sm border border-gray-200 p-5 flex flex-col gap-6 overflow-hidden">
        <div>
          <label className="text-xs font-bold text-gray-400 uppercase tracking-wider mb-2.5 block flex items-center gap-1">
            <Users className="w-3 h-3" /> Étudiant
          </label>
           <select 
              className="w-full p-2.5 border border-gray-200 rounded-xl bg-gray-50 font-medium text-gray-700"
              value={selectedStudentId}
              onChange={(e) => setSelectedStudentId(e.target.value)}
            >
              {students.map(s => (
                <option key={s.id} value={s.id}>{s.name}</option>
              ))}
            </select>
        </div>

        <div>
            <label className="text-xs font-bold text-gray-400 uppercase tracking-wider mb-2.5 block flex items-center gap-1">
                <FileText className="w-3 h-3" /> Examen
            </label>
            <select 
              className="w-full p-2.5 border border-gray-200 rounded-xl bg-gray-50 font-medium text-gray-700"
              value={selectedExerciseId}
              onChange={(e) => setSelectedExerciseId(e.target.value)}
            >
              {exercises.map(e => (
                <option key={e.id} value={e.id}>{e.title}</option>
              ))}
            </select>
        </div>

        <div className="pt-2 border-t border-gray-100">
           <label className="flex items-center gap-2 cursor-pointer p-2 rounded-lg hover:bg-gray-50 transition-colors">
              <input 
                type="checkbox" 
                checked={autoCorrect}
                onChange={(e) => setAutoCorrect(e.target.checked)}
                className="w-4 h-4 text-blue-600 rounded border-gray-300 focus:ring-blue-500"
              />
              <span className="text-sm font-medium text-gray-700 flex items-center gap-1">
                 <Zap className={`w-3 h-3 ${autoCorrect ? 'text-yellow-500 fill-yellow-500' : 'text-gray-400'}`} />
                 Correction auto après upload
              </span>
           </label>
        </div>
        
        {/* Export Section */}
        <div className="pt-2 border-t border-gray-100 space-y-2">
           <label className="text-xs font-bold text-gray-400 uppercase tracking-wider block mb-1">Exports (Excel/CSV)</label>
           <button onClick={handleExportScores} className="w-full flex items-center gap-2 p-2 text-sm text-gray-700 hover:bg-gray-50 rounded-lg transition-colors border border-gray-100">
               <Download className="w-4 h-4 text-blue-600" />
               <span>Exporter Notes</span>
           </button>
           <button onClick={handleExportResponses} className="w-full flex items-center gap-2 p-2 text-sm text-gray-700 hover:bg-gray-50 rounded-lg transition-colors border border-gray-100">
               <FileSpreadsheet className="w-4 h-4 text-green-600" />
               <span>Exporter Réponses</span>
           </button>
        </div>

        <div className="flex-1 overflow-y-auto pr-1">
           {selectedExercise && (
               <div className="space-y-2 mt-4">
                   <h4 className="text-xs font-bold text-gray-400 uppercase">Détails questions</h4>
                   {selectedExercise.questions.map((q, idx) => {
                       const res = currentSubmission?.results?.[q.id];
                       return (
                           <div key={q.id} className="text-sm p-3 border border-gray-100 rounded-lg bg-gray-50">
                               <div className="flex justify-between font-medium">
                                   <span>Q{q.number}</span>
                                   {res ? (
                                       <span className={res.score > 0 ? "text-green-600" : "text-red-500"}>
                                           {res.score}/{q.maxPoints}
                                       </span>
                                   ) : <span className="text-gray-400">-</span>}
                               </div>
                           </div>
                       );
                   })}
               </div>
           )}
        </div>
      </div>

      {/* Main Area */}
      <div className="flex-1 flex flex-col gap-4 min-w-0">
        <div className="bg-white rounded-2xl shadow-sm border border-gray-200 flex-1 flex flex-col overflow-hidden">
            {/* Header */}
            <div className="px-6 py-4 border-b border-gray-100 flex justify-between items-center bg-white/50 backdrop-blur-sm">
              <div>
                <h3 className="font-bold text-gray-800 text-lg">
                  {selectedExercise?.title}
                </h3>
                <p className="text-xs text-gray-500">
                    Copie de {students.find(s => s.id === selectedStudentId)?.name}
                </p>
              </div>
              <div className="flex items-center gap-4">
                 {currentSubmission?.status === 'graded' && (
                     <div className="text-right">
                         <span className="text-xs text-gray-400 uppercase font-bold block">Note Globale</span>
                         <span className="text-2xl font-bold text-blue-600">{totalScore} <span className="text-sm text-gray-400">/ {maxScore}</span></span>
                     </div>
                 )}
                 <div className="flex gap-2">
                    <input 
                      key={selectedStudentId} 
                      type="file" 
                      ref={fileInputRef} 
                      accept="image/*" 
                      className="hidden" 
                      onChange={handleFileUpload} 
                    />
                    <Button variant="secondary" onClick={() => fileInputRef.current?.click()} className="text-xs h-9">
                    <Upload className="w-4 h-4 mr-1.5" /> Charger Copie
                    </Button>
                    <Button 
                      onClick={() => runFullGrading()} 
                      disabled={!currentSubmission?.imageUrl || isProcessing}
                      variant="primary"
                      className="text-xs h-9 bg-blue-600 hover:bg-blue-700"
                    >
                      <Sparkles className="w-4 h-4 mr-1.5" /> 
                      Corriger
                    </Button>
                 </div>
              </div>
            </div>

            {/* Content */}
            <div className="flex-1 overflow-y-auto p-6 flex flex-col xl:flex-row gap-6 bg-gray-50/30">
                <div className="flex-1 bg-white rounded-xl border border-gray-200 overflow-hidden flex flex-col">
                     {currentSubmission?.imageUrl ? (
                        <div className="relative flex-1 bg-slate-800 flex items-center justify-center p-4">
                            <img src={currentSubmission.imageUrl} className="max-h-full max-w-full object-contain" alt="Copie" />
                        </div>
                     ) : (
                        <div className="flex-1 flex flex-col items-center justify-center text-gray-400">
                             <Upload className="w-12 h-12 opacity-20 mb-2" />
                             <p>Veuillez charger l'image de la copie complète</p>
                        </div>
                     )}
                     
                     {/* Zone de bas de page si on veut ajouter des actions supplémentaires */}
                </div>

                {/* Detailed Feedback Panel */}
                <div className="w-full xl:w-96 bg-white rounded-xl border border-gray-200 p-4 overflow-y-auto">
                    <h4 className="font-bold text-gray-800 mb-4 flex items-center gap-2">
                        <GraduationCap className="w-5 h-5 text-indigo-600" />
                        Détails Correction
                    </h4>
                    {currentSubmission?.results && Object.keys(currentSubmission.results).length > 0 ? (
                        <div className="space-y-4">
                            {selectedExercise?.questions.map(q => {
                                const res = currentSubmission.results[q.id];
                                if (!res) return null;
                                return (
                                    <div key={q.id} className="p-3 bg-gray-50 rounded-lg border border-gray-100">
                                        <div className="flex justify-between mb-2">
                                            <span className="font-bold text-sm text-gray-700">Question {q.number}</span>
                                            <span className={`text-sm font-bold ${res.score === q.maxPoints ? 'text-green-600' : 'text-orange-500'}`}>
                                                {res.score}/{q.maxPoints}
                                            </span>
                                        </div>
                                        <p className="text-xs text-gray-600 mb-2">{res.feedback}</p>
                                        <div className="text-[10px] text-gray-400 italic bg-white p-2 rounded border border-gray-100">
                                            " {res.transcription} "
                                        </div>
                                    </div>
                                )
                            })}
                        </div>
                    ) : (
                        <p className="text-sm text-gray-400 text-center py-10">Les résultats s'afficheront ici après correction.</p>
                    )}
                </div>
            </div>
        </div>
      </div>
    </div>
  );
};

// 4. Dashboard Component
const Dashboard = ({ 
  exercises, 
  students, 
  submissions,
  onNavigate
}: { 
  exercises: Exercise[], 
  students: Student[], 
  submissions: Submission[],
  onNavigate: (view: AppView) => void
}) => {
  // Simple stats
  const totalSubmissions = submissions.filter(s => s.status === 'graded').length;
  // Progress depends on total students vs unique submissions per exercise
  const totalAssignments = exercises.length * students.length;
  const progress = totalAssignments > 0 ? (totalSubmissions / totalAssignments) * 100 : 0;
  
  return (
    <div className="max-w-6xl mx-auto space-y-8">
      <header className="mb-10">
        <h1 className="text-3xl font-bold text-gray-900 tracking-tight">Tableau de Bord</h1>
        <p className="text-gray-500 mt-1">Vue d'ensemble de vos activités d'évaluation.</p>
      </header>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
        <div className="bg-white p-6 rounded-2xl shadow-sm border border-gray-100 relative overflow-hidden group hover:shadow-md transition-all">
          <div className="relative z-10">
            <div className="w-12 h-12 bg-blue-50 rounded-xl flex items-center justify-center text-blue-600 mb-4">
              <BookOpen className="w-6 h-6" />
            </div>
            <span className="text-4xl font-bold text-gray-800 block mb-1">{exercises.length}</span>
            <h3 className="text-gray-500 font-medium text-sm uppercase tracking-wide">Examens Créés</h3>
            <button onClick={() => onNavigate(AppView.EXAM_EDITOR)} className="text-blue-600 text-sm font-semibold mt-4 flex items-center gap-1 hover:gap-2 transition-all">
              Gérer <ChevronRight className="w-4 h-4" />
            </button>
          </div>
        </div>
        {/* ... Other dashboard cards similar to before but simpler ... */}
         <div className="bg-white p-6 rounded-2xl shadow-sm border border-gray-100 relative overflow-hidden group hover:shadow-md transition-all">
          <div className="relative z-10">
            <div className="w-12 h-12 bg-indigo-50 rounded-xl flex items-center justify-center text-indigo-600 mb-4">
              <Users className="w-6 h-6" />
            </div>
            <span className="text-4xl font-bold text-gray-800 block mb-1">{students.length}</span>
            <h3 className="text-gray-500 font-medium text-sm uppercase tracking-wide">Étudiants</h3>
             <button onClick={() => onNavigate(AppView.STUDENTS)} className="text-indigo-600 text-sm font-semibold mt-4 flex items-center gap-1 hover:gap-2 transition-all">
              Gérer <ChevronRight className="w-4 h-4" />
            </button>
          </div>
        </div>
        <div className="bg-white p-6 rounded-2xl shadow-sm border border-gray-100 relative overflow-hidden group hover:shadow-md transition-all">
            <div className="relative z-10">
                 <div className="w-12 h-12 bg-green-50 rounded-xl flex items-center justify-center text-green-600 mb-4">
                    <CheckCircle className="w-6 h-6" />
                </div>
                <span className="text-4xl font-bold text-gray-800 block mb-1">{Math.round(progress)}%</span>
                <h3 className="text-gray-500 font-medium text-sm uppercase tracking-wide">Copies Corrigées</h3>
            </div>
        </div>
      </div>
    </div>
  );
};

// --- Welcome Screen Component ---
const WelcomeScreen = ({ 
  onEnter,
  projectName,
  setProjectName
}: { 
  onEnter: () => void,
  projectName: string,
  setProjectName: (s: string) => void
}) => {
  return (
    <div className="fixed inset-0 bg-slate-100 flex items-center justify-center p-4 z-50">
      <div className="bg-white/80 backdrop-blur-xl p-10 rounded-3xl shadow-2xl border border-white/50 max-w-md w-full text-center relative overflow-hidden">
        <div className="relative z-10">
          <div className="w-20 h-20 bg-gradient-to-br from-blue-600 to-indigo-600 rounded-2xl flex items-center justify-center mx-auto mb-6 shadow-lg shadow-blue-500/30 text-white transform rotate-3">
             <BarChart3 className="w-10 h-10" />
          </div>
          <h1 className="text-4xl font-bold text-gray-900 mb-2 tracking-tight">ExamGrader</h1>
          <p className="text-gray-500 mb-8 font-medium">Plateforme professionnelle de gestion et correction d'examens</p>
          
          <div className="mb-8 text-left">
              <Input 
                 label="Nom du Projet / Classe"
                 placeholder="Ex: Maths Seconde B"
                 value={projectName}
                 onChange={(e) => setProjectName(e.target.value)}
                 className="text-lg py-3"
                 autoFocus
              />
          </div>

          <Button onClick={onEnter} variant="gradient" className="w-full py-4 text-lg" disabled={!projectName.trim()}>
             Entrer
          </Button>
        </div>
      </div>
    </div>
  );
};

// --- Main App Component ---

const App: React.FC = () => {
  const [hasEntered, setHasEntered] = useState(false);
  const [currentView, setCurrentView] = useState<AppView>(AppView.DASHBOARD);
  const fileImportRef = useRef<HTMLInputElement>(null);
  
  // App State with Persistence
  const [projectName, setProjectName] = useState(() => {
    return localStorage.getItem('exam_grader_project_name') || '';
  });

  const [exercises, setExercises] = useState<Exercise[]>(() => {
    const saved = localStorage.getItem('exercises');
    if (saved) {
        try {
            const parsed = JSON.parse(saved);
            // Fix Date objects lost in JSON stringify
            return parsed.map((e: any) => ({...e, createdAt: new Date(e.createdAt)}));
        } catch(e) { console.error(e); }
    }
    return [];
  });

  const [students, setStudents] = useState<Student[]>(() => {
    const saved = localStorage.getItem('students');
    return saved ? JSON.parse(saved) : [];
  });

  const [submissions, setSubmissions] = useState<Submission[]>(() => {
    const saved = localStorage.getItem('submissions');
    return saved ? JSON.parse(saved) : [];
  });

  // Save to LocalStorage on change
  useEffect(() => {
    if (projectName) localStorage.setItem('exam_grader_project_name', projectName);
  }, [projectName]);

  useEffect(() => {
    localStorage.setItem('exercises', JSON.stringify(exercises));
  }, [exercises]);

  useEffect(() => {
    localStorage.setItem('students', JSON.stringify(students));
  }, [students]);

  useEffect(() => {
    localStorage.setItem('submissions', JSON.stringify(submissions));
  }, [submissions]);

  // --- Global Project Management Functions ---

  const exportProject = () => {
    const projectData = {
        version: "1.0",
        timestamp: new Date().toISOString(),
        projectName,
        exercises,
        students,
        submissions
    };
    const safeName = projectName.replace(/[^a-z0-9]/gi, '_').toLowerCase();
    downloadJSON(projectData, `${safeName}_Backup_${new Date().toISOString().split('T')[0]}.json`);
  };

  const importProject = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    if (!confirm("ATTENTION : L'importation va écraser toutes les données actuelles (exercices, étudiants, notes). Voulez-vous continuer ?")) {
        e.target.value = '';
        return;
    }

    const reader = new FileReader();
    reader.onload = (event) => {
        try {
            const text = event.target?.result as string;
            const data = JSON.parse(text);

            if (!data.exercises || !data.students) {
                throw new Error("Format de fichier invalide");
            }

            // Restore data and rehydrate Dates
            const restoredExercises = (data.exercises || []).map((ex: any) => ({
                ...ex,
                createdAt: new Date(ex.createdAt)
            }));

            if(data.projectName) setProjectName(data.projectName);
            setExercises(restoredExercises);
            setStudents(data.students || []);
            setSubmissions(data.submissions || []);
            
            alert("Projet restauré avec succès !");
        } catch (err) {
            console.error(err);
            alert("Erreur lors de l'importation du fichier. Vérifiez qu'il s'agit bien d'une sauvegarde ExamGrader.");
        }
    };
    reader.readAsText(file);
    e.target.value = ''; // Reset input
  };

  const resetProject = () => {
     if(confirm("Êtes-vous sûr de vouloir TOUT effacer et commencer un nouveau projet ? Cette action est irréversible (pensez à sauvegarder avant).")) {
         setExercises([]);
         setStudents([]);
         setSubmissions([]);
         setProjectName('');
         setHasEntered(false);
         localStorage.removeItem('exercises');
         localStorage.removeItem('students');
         localStorage.removeItem('submissions');
         localStorage.removeItem('exam_grader_project_name');
         localStorage.removeItem('exam_draft');
         setCurrentView(AppView.DASHBOARD);
     }
  };

  if (!hasEntered) {
    return (
        <WelcomeScreen 
            onEnter={() => setHasEntered(true)} 
            projectName={projectName}
            setProjectName={setProjectName}
        />
    );
  }

  // Helper for nav items
  const SidebarItem = ({ view, icon: Icon, label }: { view?: AppView, icon: any, label: string }) => {
    const isActive = view === currentView;
    return (
      <button
        onClick={() => view && setCurrentView(view)}
        className={`w-full flex items-center gap-3 px-4 py-3 rounded-xl transition-all duration-200 text-sm font-medium
          ${isActive ? 'bg-gradient-to-r from-blue-600 to-indigo-600 text-white shadow-md' : 'text-gray-600 hover:bg-white hover:text-gray-900'}`}
      >
        <Icon className={`w-4 h-4 ${isActive ? 'text-white' : 'text-gray-500'}`} />
        <span>{label}</span>
      </button>
    );
  };

  return (
    <div className="flex h-screen bg-slate-100 text-slate-900 overflow-hidden font-sans">
      <aside className="w-72 bg-slate-50/50 border-r border-gray-200 flex flex-col hidden md:flex backdrop-blur-md">
        <div className="p-6">
           <div className="flex items-center gap-3 mb-1">
             <div className="w-10 h-10 bg-gradient-to-br from-blue-600 to-indigo-600 rounded-xl flex items-center justify-center text-white shadow-md">
               <FolderOpen className="w-5 h-5" />
             </div>
             <div className="overflow-hidden">
               <h1 className="text-sm font-bold text-gray-900 truncate" title={projectName || 'ExamGrader'}>{projectName || 'ExamGrader'}</h1>
               <span className="text-xs text-gray-400">Projet Actif</span>
             </div>
           </div>
        </div>
        
        <nav className="flex-1 px-4 overflow-y-auto flex flex-col gap-1">
            <SidebarItem view={AppView.DASHBOARD} icon={LayoutDashboard} label="Tableau de bord" />
            <SidebarItem view={AppView.EXAM_EDITOR} icon={BookOpen} label="Examens" />
            <SidebarItem view={AppView.STUDENTS} icon={Users} label="Étudiants" />
            <SidebarItem view={AppView.GRADING} icon={PenTool} label="Correction" />
            
            <div className="mt-auto pt-6 pb-6 border-t border-gray-200/50">
                <div className="px-4 mb-2">
                    <span className="text-xs font-bold text-gray-400 uppercase tracking-wider flex items-center gap-2">
                        <Database className="w-3 h-3" />
                        Gestion de Projet
                    </span>
                </div>
                <button 
                    onClick={exportProject}
                    className="w-full flex items-center gap-3 px-4 py-3 text-sm font-medium text-gray-600 hover:bg-white hover:text-blue-600 rounded-xl transition-all group"
                >
                    <HardDriveDownload className="w-4 h-4 group-hover:text-blue-500" />
                    <span>Sauvegarder Projet</span>
                </button>
                <button 
                    onClick={() => fileImportRef.current?.click()}
                    className="w-full flex items-center gap-3 px-4 py-3 text-sm font-medium text-gray-600 hover:bg-white hover:text-indigo-600 rounded-xl transition-all group"
                >
                    <HardDriveUpload className="w-4 h-4 group-hover:text-indigo-500" />
                    <span>Charger Sauvegarde</span>
                </button>
                <button 
                    onClick={resetProject}
                    className="w-full flex items-center gap-3 px-4 py-3 text-sm font-medium text-red-500 hover:bg-red-50 hover:text-red-600 rounded-xl transition-all group mt-2 border border-dashed border-red-100 hover:border-red-200"
                >
                    <RotateCcw className="w-4 h-4" />
                    <span>Nouveau Projet (Reset)</span>
                </button>
                {/* Hidden input for file loading */}
                <input 
                    type="file" 
                    ref={fileImportRef} 
                    className="hidden" 
                    accept=".json" 
                    onChange={importProject} 
                />
            </div>
        </nav>
      </aside>

      {/* Main Content */}
      <main className="flex-1 overflow-y-auto p-4 md:p-10 relative">
        <div className="animate-fade-in">
          {currentView === AppView.DASHBOARD && (
            <Dashboard 
              exercises={exercises} 
              students={students} 
              submissions={submissions}
              onNavigate={setCurrentView}
            />
          )}
          {currentView === AppView.EXAM_EDITOR && (
            <ExamEditor exercises={exercises} setExercises={setExercises} />
          )}
          {currentView === AppView.STUDENTS && (
            <StudentManager students={students} setStudents={setStudents} />
          )}
          {currentView === AppView.GRADING && (
            <GradingSession 
              exercises={exercises} 
              students={students} 
              submissions={submissions}
              setSubmissions={setSubmissions}
            />
          )}
        </div>
      </main>
    </div>
  );
};

export default App;