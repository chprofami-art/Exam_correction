
import React, { useState, useRef, useEffect, useMemo } from 'react';
import { 
  Plus, Trash2, Users, BookOpen, CheckCircle, Upload, Brain, LayoutDashboard, PenTool, Sparkles, 
  ArrowLeft, Save, X, FileCheck, FolderOpen, RotateCcw, HardDriveDownload, HardDriveUpload,
  Info, ListPlus, UserPlus, Files, Image as ImageIcon, FileText, AlertCircle, CopyPlus,
  Edit2, Check, Target, Download, FileSpreadsheet, MessageSquareText, ChevronRight,
  BarChart3, Database, Activity, ClipboardCheck, Eye, FileJson, RotateCw, ChevronLeft,
  ChevronRight as ChevronRightIcon, ArrowUp, ArrowDown, MoveHorizontal, ZapOff,
  Type as TypeIcon, ListOrdered, FileSearch
} from 'lucide-react';
import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import * as xlsx from 'xlsx';
import { Button } from './components/Button';
import { Input } from './components/Input';
import { AppView, Question, QuestionType, Student, Submission, Exercise, GradingResult } from './types';
import { gradeExercise, parseExamContent, parseFullExamDocument, extractSolutionsFromDocument, solveQuestion, refineCorrectAnswer, getIsFreeModelActive, resetModelFallback, getNextMidnightPT } from './services/geminiService';
import { getImagesFromPdf } from './services/pdfService';
import * as mammoth from 'mammoth';
import JSZip from 'jszip';

// --- Gestion IndexedDB pour les gros volumes (100 Mo) ---

const DB_NAME = 'ProfAssistantDB';
const STORE_NAME = 'submissions';
const TOTAL_QUOTA_MB = 300;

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

const generateId = () => {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) {
    return crypto.randomUUID();
  }
  // Fallback robuste pour les contextes non sécurisés ou anciens navigateurs
  return Date.now().toString(36) + Math.random().toString(36).substring(2);
};

const getStorageUsage = async (submissions: Submission[]) => {
  let totalBytes = 0;
  const seenUrls = new Set<string>();
  submissions.forEach(s => {
    s.imageUrls.forEach(url => {
      if (!seenUrls.has(url)) {
        seenUrls.add(url);
        totalBytes += url.length * 2;
      }
    });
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
  const fileStudentImportRef = useRef<HTMLInputElement>(null);
  const [storageStatus, setStorageStatus] = useState({ percentage: 0, usedMB: "0" });
  const [apiUsageCount, setApiUsageCount] = useState(getApiUsageCount());
  const [isFreeModeActive, setIsFreeModeActive] = useState(getIsFreeModelActive());
  const [quotaRestoreTime, setQuotaRestoreTime] = useState<Date | null>(getIsFreeModelActive() ? getNextMidnightPT() : null);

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
  const [exerciseGeneralCriteria, setExerciseGeneralCriteria] = useState('');
  const [stagedQuestions, setStagedQuestions] = useState<Question[]>([]);
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [includeScansInExport, setIncludeScansInExport] = useState(true);
  const [bulkText, setBulkText] = useState('');
  const [isParsing, setIsParsing] = useState(false);
  const [selectedExtractionType, setSelectedExtractionType] = useState<QuestionType>(QuestionType.MULTIPLE_CHOICE);
  const examFileInputRef = useRef<HTMLInputElement>(null);
  const [isImportingExamFile, setIsImportingExamFile] = useState(false);
  const solutionFileInputRef = useRef<HTMLInputElement>(null);
  const [isImportingSolutionFile, setIsImportingSolutionFile] = useState(false);

  const handleSolutionFileUpload = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file || stagedQuestions.length === 0) {
       if (stagedQuestions.length === 0) alert("Veuillez d'abord ajouter ou importer des questions.");
       return;
    }

    event.target.value = '';
    setIsImportingSolutionFile(true);

    try {
      const isWord = file.name.endsWith('.docx');
      let extractedText: string | null = null;
      let inlineData: { mimeType: string, data: string } | null = null;

      if (isWord) {
         const buffer = await file.arrayBuffer();
         const res = await mammoth.extractRawText({ arrayBuffer: buffer });
         extractedText = res.value;
      } else if (file.type.startsWith('image/') || file.type === 'application/pdf') {
         const reader = new FileReader();
         const base64Promise = new Promise<string>((resolve) => {
             reader.onloadend = () => resolve(reader.result as string);
         });
         reader.readAsDataURL(file);
         const base64string = await base64Promise;
         const split = base64string.split(',');
         inlineData = { mimeType: file.type, data: split[1] };
      } else {
         extractedText = await file.text();
      }

      const results = await extractSolutionsFromDocument(inlineData, extractedText, stagedQuestions);
      
      if (results && results.questionsSolutions && results.questionsSolutions.length > 0) {
         if (results.generalCriteria) {
           setExerciseGeneralCriteria(prev => {
             const newCrit = prev ? prev + '\n\n' + results.generalCriteria : results.generalCriteria;
             return newCrit;
           });
         }
         const updatedQuestions = stagedQuestions.map(q => {
            const foundResult = results.questionsSolutions.find((r: any) => r.id === q.id);
            if (foundResult) {
                return {
                    ...q,
                    correctAnswer: foundResult.correctAnswer || q.correctAnswer,
                    criteria: foundResult.criteria?.map((c: any) => ({ id: generateId(), text: c.text, points: c.points })) || q.criteria
                };
            }
            return q;
         });
         setStagedQuestions(updatedQuestions);
         alert("Le corrigé a été importé et appliqué avec succès.");
      } else {
         alert("Aucune correspondance trouvée avec les questions existantes.");
      }
    } catch (e) {
      console.error(e);
      alert("Erreur lors de l'importation du corrigé.");
    } finally {
      setIsImportingSolutionFile(false);
    }
  };

  const handleExamFileUpload = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;

    event.target.value = '';
    setIsImportingExamFile(true);
    
    try {
      const isWord = file.name.endsWith('.docx');
      let extractedText: string | null = null;
      let inlineData: { mimeType: string, data: string } | null = null;

      if (isWord) {
         const buffer = await file.arrayBuffer();
         const res = await mammoth.extractRawText({ arrayBuffer: buffer });
         extractedText = res.value;
      } else if (file.type.startsWith('image/') || file.type === 'application/pdf') {
         const reader = new FileReader();
         const base64Promise = new Promise<string>((resolve) => {
             reader.onloadend = () => resolve(reader.result as string);
         });
         reader.readAsDataURL(file);
         const base64string = await base64Promise;
         const split = base64string.split(',');
         inlineData = { mimeType: file.type, data: split[1] };
      } else {
         extractedText = await file.text();
      }

      const results = await parseFullExamDocument(inlineData, extractedText);
      
      if (results && results.length > 0) {
         const newExercises = results.map((res: any) => ({
            id: generateId(),
            title: res.title || "Examen Importé",
            createdAt: new Date(),
            generalCriteria: res.generalCriteria || "",
            questions: res.questions.map((q: any) => ({
               id: generateId(),
               number: q.number || "1",
               text: q.text || "",
               type: q.type === 'QCM' ? QuestionType.MULTIPLE_CHOICE : QuestionType.TEXT,
               maxPoints: q.maxPoints || 1,
               options: q.options || [],
               correctAnswer: q.correctAnswer || '',
               criteria: q.criteria?.map((c: any) => ({ id: generateId(), text: c.text, points: c.points })) || []
            }))
         }));

         setExercises(prev => [...prev, ...newExercises]);
         setEditingId(newExercises[0].id);
         setExerciseTitle(newExercises[0].title);
         setExerciseGeneralCriteria(newExercises[0].generalCriteria || "");
         setStagedQuestions(newExercises[0].questions);
         setEditorMode('create');
      } else {
         alert("Aucun exercice détecté dans le fichier.");
      }

    } catch (e) {
      console.error(e);
      alert("Erreur lors de l'importation de l'examen.");
    } finally {
      setIsImportingExamFile(false);
    }
  };

  // Etats pour ajout d'étudiant
  const [isAddingStudent, setIsAddingStudent] = useState(false);
  const [isBulkAddingStudent, setIsBulkAddingStudent] = useState(false);
  const [newStudentName, setNewStudentName] = useState('');
  const [bulkStudentNames, setBulkStudentNames] = useState('');

  // Etats pour la nouvelle session et l'édition du nom du projet
  const [isResettingProject, setIsResettingProject] = useState(false);
  const [newProjectName, setNewProjectName] = useState('');
  const [isEditingProjectName, setIsEditingProjectName] = useState(false);
  const [selectedStudentForGrading, setSelectedStudentForGrading] = useState<string | null>(null);
  
  // Etat pour ajuster manuellement la note totale d'un exercice pour un étudiant
  const [editingAdjustedScore, setEditingAdjustedScore] = useState<{sId: string, eId: string} | null>(null);
  const [tempExScore, setTempExScore] = useState<number>(0);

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
    const handleFallback = () => {
      setIsFreeModeActive(true);
      setQuotaRestoreTime(getNextMidnightPT());
    };
    const handleFallbackReset = () => {
      setIsFreeModeActive(false);
      setQuotaRestoreTime(null);
    };
    window.addEventListener('api_call_recorded', handleApiUpdate);
    window.addEventListener('gemini_fallback_active', handleFallback);
    window.addEventListener('gemini_fallback_reset', handleFallbackReset);
    return () => {
      window.removeEventListener('api_call_recorded', handleApiUpdate);
      window.removeEventListener('gemini_fallback_active', handleFallback);
      window.removeEventListener('gemini_fallback_reset', handleFallbackReset);
    };
  }, []);

  const resetProject = () => {
    setIsResettingProject(true);
    setNewProjectName('');
  };

  const handleConfirmReset = () => {
    if (!newProjectName.trim()) return;
    setExercises([]); 
    setStudents([]); 
    setSubmissions([]); 
    setProjectName(newProjectName.trim());
    localStorage.clear(); 
    sessionStorage.clear(); 
    indexedDB.deleteDatabase(DB_NAME);
    safeSave('exam_grader_project_name', newProjectName.trim());
    setIsResettingProject(false);
    setCurrentView(AppView.DASHBOARD);
  };

  const exportProject = () => {
    const data = { version: "5.0", projectName, exercises, students, submissions };
    downloadFile(JSON.stringify(data, null, 2), `${projectName.replace(/\s+/g, '_')}_backup.json`, 'application/json');
  };

  const getSubmissionScore = (sub: Submission) => {
    if (sub.adjustedScore !== undefined) return sub.adjustedScore;
    return (Object.values(sub.results) as GradingResult[]).reduce((a, r) => a + (r.score || 0), 0);
  };

  const getRotatedImageDataURL = (dataUrl: string, rotation: number): Promise<string> => {
    if (!rotation || rotation === 0) return Promise.resolve(dataUrl);
    return new Promise((resolve) => {
      const img = new Image();
      img.onload = () => {
        const canvas = document.createElement('canvas');
        const ctx = canvas.getContext('2d')!;
        if (rotation === 90 || rotation === 270) {
          canvas.width = img.height;
          canvas.height = img.width;
        } else {
          canvas.width = img.width;
          canvas.height = img.height;
        }
        ctx.translate(canvas.width / 2, canvas.height / 2);
        ctx.rotate((rotation * Math.PI) / 180);
        ctx.drawImage(img, -img.width / 2, -img.height / 2);
        resolve(canvas.toDataURL('image/jpeg', 0.8));
      };
      img.src = dataUrl;
    });
  };

  const getImageDimensions = (dataUrl: string): Promise<{ width: number, height: number }> => {
    return new Promise((resolve) => {
      const img = new Image();
      img.onload = () => {
        resolve({ width: img.width, height: img.height });
      };
      img.src = dataUrl;
    });
  };

  const generateStudentGlobalPDF = async (student: Student, includeScans: boolean) => {
    const doc = new jsPDF();
    const pageWidth = doc.internal.pageSize.getWidth();
    const pageHeight = doc.internal.pageSize.getHeight();
    
    doc.setFontSize(22); doc.setTextColor(30, 64, 175);
    doc.text(`Bilan des compétences : ${student.name}`, 15, 20);
    doc.setFontSize(14); doc.setTextColor(100);
    doc.text(`ID : ${student.id} | Session : ${projectName || 'Sans nom'}`, 15, 30);
    doc.setDrawColor(200); doc.line(15, 35, pageWidth - 15, 35);
    
    let currentY = 45;
    let grandTotalScore = 0;
    let grandTotalMax = 0;

    exercises.forEach((ex, idx) => {
      const sub = submissions.find(s => s.exerciseId === ex.id && s.studentId === student.id);
      
      const exMax = ex.questions.reduce((a, q) => a + q.maxPoints, 0);
      const exScore = sub && sub.status === 'graded' ? getSubmissionScore(sub) : null;
      
      if (exScore !== null) {
         grandTotalScore += exScore;
      }
      grandTotalMax += exMax;

      if (currentY > pageHeight - 40) {
        doc.addPage();
        currentY = 20;
      }

      const scoreText = exScore !== null ? `[ ${exScore.toFixed(1)} / ${exMax} ]` : `[ Not Corrected ]`;

      doc.setFontSize(16); doc.setTextColor(30, 64, 175);
      doc.text(`Exercice ${idx + 1} : ${ex.title}  ${scoreText}`, 15, currentY);
      
      currentY += 10;
      
      if (sub && sub.status === 'graded') {
         const tableData = ex.questions.map(q => {
           const res = sub.results[q.id] as GradingResult | undefined;
           return [ q.text, res?.transcription || "...", res?.feedback || "...", `${res?.score || 0}/${q.maxPoints}` ];
         });
         
         autoTable(doc, {
           startY: currentY, 
           head: [['Question', 'Transcription', 'Remarques', 'Note']], 
           body: tableData,
           styles: { fontSize: 9 }, headStyles: { fillColor: [30, 64, 175] },
           alternateRowStyles: { fillColor: [245, 247, 250] },
         });
         
         currentY = (doc as any).lastAutoTable.finalY + 15;
      } else {
         doc.setFontSize(12); doc.setTextColor(200, 50, 50);
         doc.text(`Not Corrected`, 15, currentY);
         currentY += 15;
      }
    });

    if (currentY > pageHeight - 60) {
        doc.addPage();
        currentY = 20;
    }

    const scaledScore = grandTotalMax > 0 ? (grandTotalScore / grandTotalMax) * 20 : 0;
    const finalScoreStr = `${scaledScore.toFixed(2)}/20`;

    // Red circle for total score
    doc.setDrawColor(220, 38, 38);
    doc.setFillColor(255, 255, 255);
    doc.setLineWidth(1);
    doc.circle(pageWidth / 2, currentY + 20, 16, 'S'); // Circle radius 16

    doc.setFontSize(14);
    doc.setTextColor(220, 38, 38);
    doc.setFont("helvetica", "bold");
    const textW = doc.getTextWidth(finalScoreStr);
    doc.text(finalScoreStr, (pageWidth - textW) / 2, currentY + 21.5);
    doc.setFont("helvetica", "normal"); // reset font style

    currentY += 45;

    if (includeScans) {
      doc.setFontSize(12);
      doc.setTextColor(100, 100, 100);
      const remark = "Please scroll down to review your scanned exam copies";
      const remW = doc.getTextWidth(remark);
      doc.text(remark, (pageWidth - remW) / 2, currentY);
      
      // Draw small arrow manually
      const arrowX = pageWidth / 2;
      const arrowY = currentY + 5;
      doc.setDrawColor(100, 100, 100);
      doc.setLineWidth(0.5);
      doc.line(arrowX, arrowY, arrowX, arrowY + 6); // vertical line
      doc.line(arrowX - 2, arrowY + 4, arrowX, arrowY + 6); // left tip
      doc.line(arrowX + 2, arrowY + 4, arrowX, arrowY + 6); // right tip
      
      currentY += 15;
    }

    if (includeScans) {
      for (const ex of exercises) {
        const sub = submissions.find(s => s.exerciseId === ex.id && s.studentId === student.id);
        if (sub && sub.imageUrls && sub.imageUrls.length > 0) {
          for (let i = 0; i < sub.imageUrls.length; i++) {
            doc.addPage();
            doc.setFontSize(12); doc.setTextColor(30, 64, 175);
            doc.text(`Annexe - ${ex.title} (Page ${i + 1}) - ${student.name}`, 15, 15);
            
            const rawUrl = sub.imageUrls[i];
            const rot = sub.rotations ? sub.rotations[i] || 0 : 0;
            const finalImgUrl = await getRotatedImageDataURL(rawUrl, rot);
            
            const { width: w, height: h } = await getImageDimensions(finalImgUrl);
            const maxW = pageWidth - 20;
            const maxH = pageHeight - 30;
            let drawW = w;
            let drawH = h;
            if (drawW > maxW) { drawH = drawH * (maxW / drawW); drawW = maxW; }
            if (drawH > maxH) { drawW = drawW * (maxH / drawH); drawH = maxH; }
            
            const fileType = finalImgUrl.startsWith('data:image/png') ? 'PNG' : 'JPEG';
            
            const x = (pageWidth - drawW) / 2;
            doc.addImage(finalImgUrl, fileType, x, 22, drawW, drawH);
          }
        }
      }
    }

    return doc;
  };

  const downloadStudentGlobalPDF = async (student: Student) => {
    const doc = await generateStudentGlobalPDF(student, includeScansInExport);
    doc.save(`${student.name.replace(/\s+/g, '_')}_corrections.pdf`);
  };

  const exportAllStudentsPDFZipped = async () => {
    const zip = new JSZip();
    
    for (const student of students) {
       const doc = await generateStudentGlobalPDF(student, includeScansInExport);
       const pdfOutput = doc.output('arraybuffer');
       zip.file(`${student.name.replace(/\s+/g, '_')}_corrections.pdf`, pdfOutput);
    }
    
    const content = await zip.generateAsync({ type: 'blob' });
    const url = URL.createObjectURL(content);
    const link = document.createElement('a');
    link.href = url;
    link.download = `Corrections_Globales_${projectName ? projectName.replace(/\s+/g, '_') : 'Session'}.zip`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const exportGlobalGradesCSV = () => {
    if (students.length === 0) return;
    const headers = ["Nom", ...exercises.map(ex => ex.title), "Total"];
    const rows = students.map(student => {
      let rowTotal = 0, rowMax = 0;
      const exScores = exercises.map(ex => {
        const sub = submissions.find(s => s.studentId === student.id && s.exerciseId === ex.id && s.status === 'graded');
        if (sub) {
          const score = getSubmissionScore(sub);
          const max = ex.questions.reduce((a, q) => a + q.maxPoints, 0);
          rowTotal += score; rowMax += max;
          return `${score.toFixed(1)}/${max}`;
        }
        return "-";
      });
      return [student.name, ...exScores, `${rowTotal.toFixed(1)} / ${rowMax.toFixed(1)}` ];
    });
    downloadFile(["\ufeff" + headers.join(","), ...rows.map(r => r.map(c => `"${c}"`).join(","))].join("\n"), `recapitulatif_global.csv`, 'text/csv;charset=utf-8;');
  };

  const exportGlobalGradesExcel = () => {
    if (students.length === 0) return;
    const headers = ["Nom", ...exercises.map(ex => ex.title), "Total"];
    const rows = students.map(student => {
      let rowTotal = 0, rowMax = 0;
      const exScores = exercises.map(ex => {
        const sub = submissions.find(s => s.studentId === student.id && s.exerciseId === ex.id && s.status === 'graded');
        if (sub) {
          const score = getSubmissionScore(sub);
          const max = ex.questions.reduce((a, q) => a + q.maxPoints, 0);
          rowTotal += score; rowMax += max;
          return `${score.toFixed(1)}/${max}`;
        }
        return "-";
      });
      return [student.name, ...exScores, `${rowTotal.toFixed(1)} / ${rowMax.toFixed(1)}`];
    });

    const worksheet = xlsx.utils.aoa_to_sheet([headers, ...rows]);
    const workbook = xlsx.utils.book_new();
    xlsx.utils.book_append_sheet(workbook, worksheet, "Notes");
    xlsx.writeFile(workbook, `recapitulatif_global.xlsx`);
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

  const importStudentList = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]; if (!file) return;
    const reader = new FileReader();
    reader.onload = (event) => {
      const content = event.target?.result as string;
      const lines = content.split(/\r?\n/).map(l => l.trim()).filter(l => l);
      if (lines.length > 0) {
        if(confirm(`Importer ${lines.length} étudiants ?`)) {
          const newStudents = lines.map(name => ({ id: generateId(), name }));
          setStudents(prev => [...prev, ...newStudents]);
        }
      } else {
        alert("Fichier vide ou format incorrect (une ligne par nom).");
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  const handleAddStudent = () => {
    if(!newStudentName.trim()) return;
    setStudents(prev => [...prev, { id: generateId(), name: newStudentName.trim() }]);
    setNewStudentName('');
    setIsAddingStudent(false);
  };

  const handleBulkAddStudents = () => {
    if (!bulkStudentNames.trim()) return;
    const lines = bulkStudentNames.split(/\r?\n/).map(l => l.trim()).filter(l => l);
    if (lines.length > 0) {
      const newStudents = lines.map(name => ({ id: generateId(), name }));
      setStudents(prev => [...prev, ...newStudents]);
      setBulkStudentNames('');
      setIsBulkAddingStudent(false);
    }
  };

  const handleEditExercise = (ex: Exercise) => {
    setEditingId(ex.id);
    setExerciseTitle(ex.title);
    setExerciseGeneralCriteria(ex.generalCriteria || '');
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
    <div className="bg-background text-on-background h-screen flex overflow-hidden">
      
      {/* SideNavBar */}
      <nav className="fixed left-0 top-0 h-full w-[260px] border-r border-slate-800 bg-slate-900 z-50 flex flex-col overflow-y-auto">
        <div className="p-6 pb-8 border-b border-slate-800">
          <div className="flex items-center gap-4 mb-2">
            <div className="w-10 h-10 rounded-lg bg-blue-600 flex items-center justify-center text-white font-bold text-xl">
              <span className="material-symbols-outlined icon-fill">school</span>
            </div>
            <div>
              <h1 className="text-xl font-bold text-white tracking-tight">ProfAssistant AI</h1>
              <p className="text-slate-400 font-public-sans antialiased text-sm font-medium mt-1">Excellence Académique</p>
            </div>
          </div>
        </div>
        
        <div className="flex-1 overflow-y-auto py-6 flex flex-col gap-2">
          <ul className="space-y-1">
            {[
                { v: AppView.DASHBOARD, i: 'dashboard', l: 'Accueil' },
                { v: AppView.EXAM_EDITOR, i: 'edit_document', l: 'Éditeur Sujet' },
                { v: AppView.STUDENTS, i: 'group', l: 'Gestion Étudiants' },
                { v: AppView.GRADING, i: 'psychology', l: 'Correction IA' }
            ].map(item => (
              <li key={item.v}>
                <button 
                  onClick={() => { setCurrentView(item.v); if(item.v === AppView.EXAM_EDITOR) setEditorMode('list'); }} 
                  className={`w-full flex items-center gap-3 px-6 py-3 font-public-sans antialiased text-sm font-medium transition-all duration-200 ease-in-out ${currentView === item.v ? 'text-white bg-slate-800 border-l-4 border-blue-600' : 'text-slate-400 hover:text-slate-100 hover:bg-slate-800/50'}`}
                >
                  <span className={`material-symbols-outlined ${currentView === item.v ? 'icon-fill' : ''}`}>{item.i}</span>
                  {item.l}
                </button>
              </li>
            ))}
          </ul>
        </div>
        
        <div className="p-6 border-t border-slate-800 flex flex-col gap-4 mt-auto">
          {isFreeModeActive && (
            <div className="bg-orange-950/30 border border-orange-900/50 rounded-lg p-3">
              <div className="flex items-center gap-2 mb-1">
                <span className="material-symbols-outlined text-sm text-orange-500">bolt</span>
                <span className="text-[10px] font-bold text-orange-500 uppercase">Mode gratuit ("Flash")</span>
              </div>
              <p className="text-[10px] text-orange-400/80 leading-tight mb-2">Quota Pro épuisé. IA Flash en cours de repli.</p>
              {quotaRestoreTime && (
                 <p className="text-[10px] text-orange-300/80 leading-tight border-t border-orange-900/30 pt-1 mt-1">
                   Restauration prévue vers :<br/>
                   <span className="font-bold">{quotaRestoreTime.toLocaleDateString()} à {quotaRestoreTime.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span> (Heure locale)
                 </p>
              )}
              <button 
                onClick={resetModelFallback}
                className="mt-2 text-[10px] bg-orange-900/30 hover:bg-orange-900/50 text-orange-400 py-1 px-2 rounded border border-orange-800/50 transition-colors w-full"
              >
                Réessayer le modèle Pro
              </button>
            </div>
          )}
          <div className="flex flex-col gap-1">
            <div className="flex items-center justify-between text-slate-400 font-public-sans antialiased text-sm font-medium">
              <div className="flex items-center gap-3"><span className="material-symbols-outlined text-sm">cloud_queue</span> Stockage</div>
              <span className="text-xs">{storageStatus.percentage}%</span>
            </div>
            <div className="w-full h-1 bg-slate-800 rounded-full overflow-hidden mt-1">
                <div className={`h-full transition-all duration-500 ${storageStatus.percentage > 90 ? 'bg-red-500' : 'bg-blue-500'}`} style={{ width: `${storageStatus.percentage}%` }} />
            </div>
          </div>
          <div className="flex items-center gap-3 text-slate-400 font-public-sans antialiased text-sm font-medium">
            <span className="material-symbols-outlined text-sm">analytics</span>
            <span>API Quota ({getApiUsageCount()})</span>
          </div>
        </div>
      </nav>

      {/* Main Content Wrapper */}
      <div className="flex-1 flex flex-col ml-[260px] relative min-w-0 h-screen">
        
        {/* TopAppBar */}
        <header className="bg-white docked full-width top-0 sticky z-40 border-b border-slate-200 h-16 flex items-center justify-between px-8 shrink-0">
          <div className="flex items-center gap-4">
            <h2 className="text-lg font-semibold text-slate-900 font-public-sans tracking-wide">
              {isEditingProjectName ? (
                <input 
                  autoFocus
                  className="bg-surface-container-low border border-primary p-1 focus:ring-1 focus:ring-primary text-slate-900 font-semibold rounded px-2 py-1 outline-none w-64"
                  value={projectName}
                  onChange={e => setProjectName(e.target.value)}
                  onBlur={() => setIsEditingProjectName(false)}
                  onKeyDown={e => { if (e.key === 'Enter') setIsEditingProjectName(false); }}
                />
              ) : (
                <span className="cursor-pointer hover:bg-surface-container-low rounded px-2 py-1 transition-colors block w-64 truncate" onClick={() => setIsEditingProjectName(true)}>
                  {projectName || 'Projet sans nom'}
                </span>
              )}
            </h2>
            <div className="flex items-center text-slate-500 font-public-sans text-sm tracking-wide bg-surface-container-low px-3 py-1.5 rounded-full">
              <span className="material-symbols-outlined text-[18px] mr-1 text-green-600">check_circle</span>
              Sauvegardé
            </div>
          </div>
          <div className="flex items-center gap-6">
            <button onClick={() => fileImportRef.current?.click()} className="text-slate-500 hover:text-blue-600 transition-colors font-medium text-sm flex items-center gap-1 cursor-pointer">
              <span className="material-symbols-outlined text-sm">upload_file</span> Importer
            </button>
            <input type="file" ref={fileImportRef} className="hidden" accept=".json" onChange={importProject} />

            <button onClick={exportProject} className="text-blue-900 font-public-sans text-sm tracking-wide font-medium hover:text-blue-600 transition-colors cursor-pointer active:opacity-70 flex items-center gap-2 bg-blue-50 px-4 py-2 rounded-lg">
              <span className="material-symbols-outlined text-[20px]">download</span>
              Exporter
            </button>
            <div className="flex items-center gap-4 text-slate-500 border-l border-slate-200 pl-6">
              <button className="hover:text-blue-600 transition-colors cursor-pointer active:opacity-70">
                <span className="material-symbols-outlined">notifications</span>
              </button>
              <button className="hover:text-blue-600 transition-colors cursor-pointer active:opacity-70">
                <span className="material-symbols-outlined">account_circle</span>
              </button>
            </div>
          </div>
        </header>

        <main className={`flex-1 overflow-y-auto bg-background ${currentView === AppView.GRADING || currentView === AppView.EXAM_EDITOR ? 'flex flex-col' : 'p-container-padding'}`}>
          <div className={currentView === AppView.GRADING || currentView === AppView.EXAM_EDITOR ? 'flex-1 flex overflow-hidden h-full' : 'max-w-6xl mx-auto space-y-gutter w-full'}>
            {currentView === AppView.DASHBOARD && (
              <div className="animate-in fade-in space-y-gutter">
                <div className="flex flex-col md:flex-row justify-between items-start md:items-end gap-6 mb-8">
                  <div>
                    <h2 className="font-headline-md text-headline-md text-on-background mb-2">Bonjour, Professeur</h2>
                    <p className="font-body-lg text-body-lg text-on-surface-variant">Voici un aperçu de vos projets en cours et des ressources du système.</p>
                  </div>
                  <button onClick={resetProject} className="bg-primary text-on-primary hover:bg-primary-container hover:text-on-primary-container px-6 py-3 rounded-lg font-title-sm text-title-sm flex items-center gap-2 transition-colors shadow-sm cursor-pointer">
                    <span className="material-symbols-outlined">add</span>
                    Nouvelle Session
                  </button>
                </div>
                
                <div className="grid grid-cols-1 md:grid-cols-12 gap-gutter">
                  <div className="md:col-span-8 grid grid-cols-1 sm:grid-cols-3 gap-gutter">
                    <div className="bg-surface-container-lowest border border-outline-variant rounded-xl p-6 flex flex-col justify-center relative overflow-hidden">
                      <div className="absolute -right-4 -top-4 w-24 h-24 bg-primary/5 rounded-full"></div>
                      <span className="font-label-caps text-label-caps text-secondary mb-2 uppercase">Sujets</span>
                      <div className="font-display-lg text-display-lg text-primary">{exercises.length}</div>
                      <div className="flex items-center gap-1 text-green-600 text-sm mt-2 font-medium">
                        <span className="material-symbols-outlined text-[16px]">arrow_upward</span>
                        <span>Corrigés existants</span>
                      </div>
                    </div>
                    <div className="bg-surface-container-lowest border border-outline-variant rounded-xl p-6 flex flex-col justify-center relative overflow-hidden">
                      <div className="absolute -right-4 -top-4 w-24 h-24 bg-tertiary/5 rounded-full"></div>
                      <span className="font-label-caps text-label-caps text-secondary mb-2 uppercase">Étudiants Inscrits</span>
                      <div className="font-display-lg text-display-lg text-tertiary">{students.length}</div>
                      <div className="flex items-center gap-2 mt-2">
                        <div className="w-full bg-surface-variant rounded-full h-1.5">
                          <div className="bg-tertiary h-1.5 rounded-full" style={{ width: '100%' }}></div>
                        </div>
                        <span className="text-sm font-medium text-tertiary">Actifs</span>
                      </div>
                    </div>
                    <div className="bg-surface-container-lowest border border-outline-variant rounded-xl p-6 flex flex-col justify-center relative overflow-hidden">
                      <div className="absolute -right-4 -top-4 w-24 h-24 bg-primary-fixed/20 rounded-full"></div>
                      <span className="font-label-caps text-label-caps text-secondary mb-2 uppercase">Copies Corrigées</span>
                      <div className="font-display-lg text-display-lg text-on-background">{submissions.filter(s => s.status === 'graded').length}<span className="text-xl text-secondary">/{submissions.length || 0}</span></div>
                      <div className="text-sm text-secondary mt-2 font-medium">Sur l'ensemble des soumissions</div>
                    </div>
                  </div>
                  
                  <div className="md:col-span-4 bg-surface-container-lowest border border-outline-variant rounded-xl p-6 flex flex-col">
                    <div className="flex items-center gap-2 mb-6 border-b border-outline-variant pb-4">
                      <span className="material-symbols-outlined text-primary">monitoring</span>
                      <h3 className="font-title-sm text-title-sm text-on-background">Monitorage des Ressources</h3>
                    </div>
                    <div className="space-y-6 flex-1">
                      <div>
                        <div className="flex justify-between items-end mb-2">
                          <div>
                            <span className="block font-label-caps text-label-caps text-secondary uppercase mb-1">Espace de Stockage</span>
                            <span className="font-body-md text-body-md font-medium">{storageStatus.usedMB} MB / {TOTAL_QUOTA_MB} MB</span>
                          </div>
                          <span className="font-body-md text-body-md text-error font-medium">{storageStatus.percentage}%</span>
                        </div>
                        <div className="w-full bg-surface-variant rounded-full h-2">
                          <div className={`h-2 rounded-full ${storageStatus.percentage > 90 ? 'bg-error' : 'bg-primary'}`} style={{ width: `${storageStatus.percentage}%` }}></div>
                        </div>
                        <p className="text-xs text-secondary mt-2">{storageStatus.percentage > 90 ? 'Approche de la limite autorisée.' : 'Espace de stockage amplement suffisant.'}</p>
                      </div>
                      <div>
                        <div className="flex justify-between items-end mb-2">
                          <div>
                            <span className="block font-label-caps text-label-caps text-secondary uppercase mb-1">Requêtes API</span>
                            <span className="font-body-md text-body-md font-medium">{getApiUsageCount()} requêtes</span>
                          </div>
                          <span className="font-body-md text-body-md text-primary font-medium"></span>
                        </div>
                        <div className="w-full bg-surface-variant rounded-full h-2">
                          <div className="bg-primary h-2 rounded-full" style={{ width: '42%' }}></div>
                        </div>
                        <p className="text-xs text-secondary mt-2">Basé sur l'utilisation du cache locale.</p>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            )}

            {currentView === AppView.EXAM_EDITOR && (
              <div className="animate-in fade-in flex flex-col h-full">
                <div className="mb-gutter shrink-0">
                  <h1 className="font-headline-md text-headline-md text-on-surface mb-2">Sujets & Banque d'Examens</h1>
                  <p className="font-body-md text-body-md text-on-surface-variant">Créez, importez et modifiez les sujets d'examens et leurs barèmes.</p>
                </div>

                <div className="flex flex-col lg:flex-row gap-gutter h-full min-h-0">
                  {/* Left Pane: Bibliothèque */}
                  <div className="w-full lg:w-[320px] bg-surface-container-lowest border border-outline-variant rounded-xl flex flex-col shrink-0 overflow-hidden">
                    <div className="p-4 border-b border-outline-variant flex items-center justify-between shrink-0 bg-surface-container-lowest sticky top-0 z-10">
                      <h2 className="font-title-sm text-title-sm text-on-surface">Bibliothèque</h2>
                      <button onClick={() => { setEditingId(null); setExerciseTitle(''); setExerciseGeneralCriteria(''); setStagedQuestions([]); setEditorMode('create'); }} className="w-8 h-8 rounded-full bg-primary text-on-primary flex items-center justify-center hover:bg-primary-container hover:text-on-primary-container transition-colors shadow-sm" title="Créer un nouveau sujet">
                        <span className="material-symbols-outlined text-[18px]">add</span>
                      </button>
                    </div>
                    <div className="overflow-y-auto flex-1 grading-scroll p-2">
                      {exercises.map(ex => (
                        <div key={ex.id} className={`p-3 rounded-lg mb-1 flex items-start gap-3 cursor-pointer transition-colors ${editingId === ex.id ? 'bg-primary/10 border border-primary/20' : 'hover:bg-surface-container border border-transparent'}`} onClick={() => handleEditExercise(ex)}>
                          <div className="w-10 h-10 rounded-lg bg-surface-container-high border border-surface-variant flex items-center justify-center shrink-0 text-secondary">
                            <span className="material-symbols-outlined text-[20px]">assignment</span>
                          </div>
                          <div className="flex-1 min-w-0 pr-2">
                            <h3 className="font-title-sm text-sm text-on-surface truncate mb-0.5">{ex.title}</h3>
                            <div className="flex items-center justify-between">
                              <p className="font-body-md text-[11px] text-on-surface-variant">{ex.questions.length} questions</p>
                            </div>
                          </div>
                          <button onClick={(e) => { e.stopPropagation(); setExercises(exercises.filter(x => x.id !== ex.id)); if(editingId === ex.id) { setEditingId(null); setExerciseTitle(''); setExerciseGeneralCriteria(''); setStagedQuestions([]); } }} className="text-secondary hover:text-error opacity-0 group-hover:opacity-100 transition-opacity p-1">
                            <span className="material-symbols-outlined text-[16px]">delete</span>
                          </button>
                        </div>
                      ))}
                      {exercises.length === 0 && <div className="p-8 text-center text-on-surface-variant text-sm border-2 border-dashed border-outline-variant rounded-lg mt-4 mx-2">Aucun examen créé.</div>}
                    </div>
                  </div>

                  {/* Right Pane: Editor */}
                  <div className="flex-1 bg-surface-container-lowest border border-outline-variant rounded-xl flex flex-col overflow-hidden min-h-0 relative">
                    <div className="p-6 border-b border-outline-variant flex items-center justify-between bg-surface-container-lowest sticky top-0 z-10 shrink-0">
                      <div className="flex-1 min-w-0 mr-4 flex items-center gap-3">
                         <span className="material-symbols-outlined text-secondary text-2xl">edit_document</span>
                         <input type="text" placeholder="Titre de l'examen..." className="w-full font-headline-md text-headline-md text-on-surface bg-transparent outline-none border-none placeholder:text-outline" value={exerciseTitle} onChange={e => setExerciseTitle(e.target.value)} />
                      </div>
                      <div className="flex items-center gap-3 shrink-0">
                         {editingId && (
                            <>
                               {!showDeleteConfirm ? (
                                  <button onClick={() => setShowDeleteConfirm(true)} className="px-4 py-2 border border-error text-error text-sm font-title-sm hover:bg-error/10 transition-colors rounded-lg flex items-center gap-2">
                                     <span className="material-symbols-outlined text-[18px]">delete</span>
                                     Supprimer
                                  </button>
                               ) : (
                                  <div className="flex items-center gap-3 bg-error/10 px-3 py-1.5 rounded-lg border border-error/30 animate-in fade-in slide-in-from-right-4 duration-200">
                                     <span className="text-xs font-title-sm text-error select-none">Supprimer définitivement ?</span>
                                     <div className="flex items-center gap-2">
                                        <button onClick={() => { 
                                            setExercises(exercises.filter(ex => ex.id !== editingId));
                                            setEditingId(null); setExerciseTitle(''); setExerciseGeneralCriteria(''); setStagedQuestions([]); setEditorMode('list');
                                            setShowDeleteConfirm(false);
                                         }} className="px-3 py-1 bg-error text-on-error rounded hover:bg-error/90 text-xs font-title-sm shadow-sm transition-colors">Oui</button>
                                        <button onClick={() => setShowDeleteConfirm(false)} className="px-3 py-1 bg-surface-container-highest border border-outline-variant text-on-surface rounded hover:brightness-95 text-xs font-title-sm shadow-sm transition-all">Non</button>
                                     </div>
                                  </div>
                               )}
                            </>
                         )}
                         <button onClick={() => { setEditingId(null); setExerciseTitle(''); setExerciseGeneralCriteria(''); setStagedQuestions([]); setEditorMode('list'); setShowDeleteConfirm(false); }} className="px-4 py-2 border border-outline-variant text-on-surface text-sm font-title-sm hover:bg-surface-container transition-colors rounded-lg">Fermer</button>
                         <button onClick={() => {
                            if (!exerciseTitle.trim()) return alert("Titre requis.");
                            if (editingId) { setExercises(exercises.map(ex => ex.id === editingId ? { ...ex, title: exerciseTitle, generalCriteria: exerciseGeneralCriteria, questions: [...stagedQuestions] } : ex)); } 
                            else { setExercises([...exercises, { id: generateId(), title: exerciseTitle, generalCriteria: exerciseGeneralCriteria, createdAt: new Date(), questions: [...stagedQuestions] }]); }
                            setEditingId(null); setExerciseTitle(''); setExerciseGeneralCriteria(''); setStagedQuestions([]); setShowDeleteConfirm(false);
                         }} className="px-4 py-2 bg-primary text-on-primary font-title-sm text-sm hover:bg-primary-container hover:text-on-primary-container transition-colors rounded-lg flex items-center gap-2 shadow-sm">
                            <span className="material-symbols-outlined text-[18px]">save</span>
                            Enregistrer
                         </button>
                      </div>
                    </div>

                    <div className="flex-1 overflow-y-auto p-4 md:p-8 grading-scroll max-w-5xl mx-auto w-full">
                      <div className="space-y-gutter">
                         
                         {/* Critères Généraux Section */}
                         <div className="bg-surface-container border border-outline-variant rounded-xl p-6 shadow-sm mb-6">
                             <div className="flex items-center gap-2 mb-3">
                               <span className="material-symbols-outlined text-secondary text-[20px]">rule_settings</span>
                               <h3 className="font-title-sm text-sm text-on-surface">Critères Généraux de l'Exercice</h3>
                             </div>
                             <div className="text-xs text-on-surface-variant font-body-md mb-3">
                               Ces critères seront appliqués globalement à toutes les questions lors de la correction par l'IA (ex: "Sanctionner de 0.5 points chaque faute d'orthographe").
                             </div>
                             <textarea 
                               className="w-full bg-surface-container-lowest border border-outline-variant rounded-lg p-3 text-sm outline-none focus:border-primary resize-vertical min-h-[80px] font-body-md text-on-surface" 
                               placeholder="Saisissez les critères globaux de correction..." 
                               value={exerciseGeneralCriteria} 
                               onChange={e => setExerciseGeneralCriteria(e.target.value)} 
                             />
                         </div>

                         {/* Extraction GenAI Section */}
                         <div className="bg-surface-container border border-outline-variant rounded-xl p-6 shadow-sm overflow-hidden relative">
                             <div className="absolute top-0 right-0 w-32 h-32 bg-primary/5 rounded-bl-full pointer-events-none"></div>
                             
                             <div className="flex items-center justify-between mb-4 relative z-10">
                               <div className="flex items-center gap-2 text-primary font-title-sm text-sm">
                                  <span className="material-symbols-outlined">auto_awesome</span> Extraction par IA
                               </div>
                               <div className="flex gap-2">
                                  <div>
                                    <input type="file" ref={solutionFileInputRef} className="hidden" accept=".pdf,.doc,.docx,.tex,.txt,image/*" onChange={handleSolutionFileUpload} />
                                    <button disabled={isImportingSolutionFile} onClick={() => solutionFileInputRef.current?.click()} className="px-4 py-1.5 bg-tertiary-container border border-outline-variant text-on-tertiary-container text-xs font-title-sm rounded-lg hover:brightness-95 transition-all shadow-sm flex items-center gap-2 disabled:opacity-50">
                                       {isImportingSolutionFile ? <span className="material-symbols-outlined text-[16px] animate-spin">refresh</span> : <span className="material-symbols-outlined text-[16px]">task</span>}
                                       {isImportingSolutionFile ? 'Analyse...' : 'Importer Corrigé'}
                                    </button>
                                  </div>
                                  <div>
                                    <input type="file" ref={examFileInputRef} className="hidden" accept=".pdf,.doc,.docx,.tex,.txt,image/*" onChange={handleExamFileUpload} />
                                    <button disabled={isImportingExamFile} onClick={() => examFileInputRef.current?.click()} className="px-4 py-1.5 bg-surface-container-lowest border border-outline-variant text-on-surface text-xs font-title-sm rounded-lg hover:bg-surface-container transition-colors shadow-sm flex items-center gap-2 disabled:opacity-50">
                                       {isImportingExamFile ? <span className="material-symbols-outlined text-[16px] animate-spin">refresh</span> : <span className="material-symbols-outlined text-[16px]">upload_file</span>}
                                       {isImportingExamFile ? 'Analyse en cours...' : 'Importer Examen Complet'}
                                    </button>
                                  </div>
                               </div>
                             </div>
                             
                             <div className="text-xs text-on-surface-variant font-body-md mb-4 border-b border-outline-variant pb-4 relative z-10">
                                L'importation d'un document complet détecte automatiquement les multiples exercices, les questions ouvertes ou QCM, et reconstruit la structure d'examen. Formats : PDF, Word, LaTeX, Images, etc.
                             </div>
                             
                             <div className="flex gap-2 mb-4 bg-surface-container-highest p-1 rounded-lg w-max relative z-10">
                                <button onClick={() => setSelectedExtractionType(QuestionType.MULTIPLE_CHOICE)} className={`px-4 py-1.5 rounded-md text-xs font-title-sm transition-all ${selectedExtractionType === QuestionType.MULTIPLE_CHOICE ? 'bg-surface-container-lowest text-on-surface shadow-sm' : 'text-on-surface-variant hover:text-on-surface'}`}>QCM</button>
                                <button onClick={() => setSelectedExtractionType(QuestionType.TEXT)} className={`px-4 py-1.5 rounded-md text-xs font-title-sm transition-all ${selectedExtractionType === QuestionType.TEXT ? 'bg-surface-container-lowest text-on-surface shadow-sm' : 'text-on-surface-variant hover:text-on-surface'}`}>Texte</button>
                             </div>

                             <textarea className="w-full h-32 p-4 bg-surface-container-lowest border border-outline-variant rounded-xl text-sm outline-none focus:border-primary resize-none placeholder:text-outline font-body-md text-on-surface relative z-10" placeholder="Extrait partiel : Collez le texte brut de questions ici. L'IA va scanner et ajouter ces questions à l'exercice courant..." value={bulkText} onChange={e => setBulkText(e.target.value)} />
                             
                             <div className="flex justify-end mt-4 relative z-10">
                               <button disabled={!bulkText.trim() || isParsing} onClick={async () => {
                                 setIsParsing(true); try { 
                                   const q = await parseExamContent(bulkText, selectedExtractionType, 2, 0); 
                                   setStagedQuestions([...stagedQuestions, ...q]); setBulkText(''); 
                                 } catch (err: any) { alert("Erreur."); } finally { setIsParsing(false); }
                               }} className="px-6 py-2 bg-secondary text-on-secondary hover:bg-secondary-container hover:text-on-secondary-container rounded-lg font-title-sm text-sm transition-colors flex items-center gap-2 disabled:opacity-50">
                                   {isParsing ? <span className="material-symbols-outlined animate-spin">refresh</span> : <span className="material-symbols-outlined text-[18px]">document_scanner</span>}
                                   {isParsing ? 'Analyse...' : 'Lancer l\'extraction'}
                               </button>
                             </div>
                         </div>

                         {/* Questions List */}
                         <div className="space-y-4">
                            {stagedQuestions.map((q, idx) => (
                               <div key={q.id} className="bg-surface-container-lowest border border-outline-variant rounded-xl p-5 shadow-sm relative group hover:border-outline transition-colors">
                                   <button onClick={() => setStagedQuestions(stagedQuestions.filter(x => x.id !== q.id))} className="absolute top-4 right-4 text-on-surface-variant hover:text-error p-1 transition-colors bg-surface-container hover:bg-error/10 rounded-full"><span className="material-symbols-outlined text-[18px]">close</span></button>
                                   
                                   <div className="flex gap-4">
                                      <div className="w-10 h-10 bg-primary/10 rounded-lg flex items-center justify-center text-primary font-title-sm text-sm shrink-0 border border-primary/20">{idx+1}</div>
                                      <div className="flex-1 space-y-4 min-w-0">
                                         
                                         <div className="flex items-center justify-between gap-4">
                                            <textarea className="w-full bg-surface-container-lowest border border-outline-variant rounded-lg p-3 text-sm font-body-lg text-on-surface outline-none focus:border-primary resize-none placeholder:text-outline" value={q.text} onChange={e => { const n = [...stagedQuestions]; n[idx].text = e.target.value; setStagedQuestions(n); }} placeholder="Enoncé de la question..." />
                                            <select value={q.type} onChange={e => { const n = [...stagedQuestions]; n[idx].type = e.target.value as QuestionType; setStagedQuestions(n); }} className="p-2 bg-surface-container rounded-lg text-sm font-title-sm outline-none border border-outline-variant text-on-surface">
                                              <option value={QuestionType.MULTIPLE_CHOICE}>QCM</option>
                                              <option value={QuestionType.TEXT}>Texte / Ouverte</option>
                                            </select>
                                         </div>

                                         {q.type === QuestionType.MULTIPLE_CHOICE && (
                                            <div className="bg-surface-container p-4 rounded-xl border border-outline-variant">
                                               <label className="text-xs font-label-caps text-secondary block mb-3 uppercase">Options de réponse</label>
                                               <div className="space-y-2">
                                                 {(q.options || []).map((opt, oIdx) => (
                                                   <div key={oIdx} className="flex gap-2">
                                                     <input className="flex-1 p-2 bg-surface-container-lowest border border-outline-variant rounded-md text-sm outline-none focus:border-primary text-on-surface" value={opt} onChange={e => { const n = [...stagedQuestions]; const opts = [...(n[idx].options || [])]; opts[oIdx] = e.target.value; n[idx].options = opts; setStagedQuestions(n); }} />
                                                     <button onClick={() => { const n = [...stagedQuestions]; const opts = [...(n[idx].options || [])]; opts.splice(oIdx, 1); n[idx].options = opts; setStagedQuestions(n); }} className="text-on-surface-variant hover:text-error p-2"><span className="material-symbols-outlined text-[18px]">delete</span></button>
                                                   </div>
                                                 ))}
                                                 <button onClick={() => { const n = [...stagedQuestions]; n[idx].options = [...(n[idx].options || []), "Nouvelle option"]; setStagedQuestions(n); }} className="text-sm font-title-sm text-primary flex items-center gap-1 hover:text-primary-container px-2 py-1 mt-2 rounded transition-colors"><span className="material-symbols-outlined text-[16px]">add_circle</span> Ajouter une option</button>
                                               </div>
                                            </div>
                                         )}

                                         <div className="bg-surface-container p-4 rounded-xl flex items-center justify-between border border-outline-variant">
                                            <div className="flex items-center gap-3">
                                               <span className="text-xs font-label-caps text-on-surface-variant uppercase">Points max:</span>
                                               <input type="number" className="w-16 bg-surface-container-lowest border border-outline-variant rounded px-2 py-1 text-sm font-title-sm text-on-surface outline-none focus:border-primary text-center" value={q.maxPoints} onChange={e => { const n = [...stagedQuestions]; n[idx].maxPoints = parseFloat(e.target.value) || 0; setStagedQuestions(n); }} />
                                            </div>
                                            <div className="flex gap-2">
                                               <button onClick={async () => { const a = await solveQuestion(q); const n = [...stagedQuestions]; n[idx].correctAnswer = a; setStagedQuestions(n); }} className="px-3 py-1.5 bg-surface-container-lowest border border-outline-variant text-on-surface text-xs font-title-sm rounded-lg hover:bg-surface-container transition-colors shadow-sm flex items-center gap-1"><span className="material-symbols-outlined text-[16px]">psychology</span> Réponse IA</button>
                                               <button onClick={async () => { 
                                                 if(!q.correctAnswer.trim()) return alert("Générez ou saisissez une réponse d'abord.");
                                                 const r = await refineCorrectAnswer(q.correctAnswer); 
                                                 const n = [...stagedQuestions]; n[idx].correctAnswer = r; setStagedQuestions(n); 
                                               }} className="px-3 py-1.5 bg-tertiary-container text-on-tertiary-container text-xs font-title-sm rounded-lg hover:brightness-95 transition-all shadow-sm flex items-center gap-1"><span className="material-symbols-outlined text-[16px]">auto_fix_high</span> Affiner</button>
                                            </div>
                                         </div>

                                         {q.type === QuestionType.TEXT && (
                                            <textarea className="w-full bg-surface-container-lowest border-2 border-outline-variant rounded-xl p-4 text-sm outline-none focus:border-primary min-h-[100px] resize-none font-body-md text-on-surface mb-2" value={q.correctAnswer} onChange={e => { const n = [...stagedQuestions]; n[idx].correctAnswer = e.target.value; setStagedQuestions(n); }} placeholder="Saisissez ou générez le corrigé type..." />
                                         )}
                                         {q.type === QuestionType.MULTIPLE_CHOICE && (
                                            <input type="text" className="w-full bg-surface-container-lowest border-2 border-outline-variant rounded-xl p-3 text-sm outline-none focus:border-primary font-body-md text-on-surface mb-2" value={q.correctAnswer} onChange={e => { const n = [...stagedQuestions]; n[idx].correctAnswer = e.target.value; setStagedQuestions(n); }} placeholder="Indiquez la ou les bonnes réponses..." />
                                         )}

                                         <div className="bg-surface-container p-4 rounded-xl border border-outline-variant mt-2">
                                           <label className="text-xs font-label-caps text-secondary block mb-3 uppercase">Critères de correction (Grille)</label>
                                           <div className="space-y-2">
                                             {(q.criteria || []).map((crit, cIdx) => (
                                               <div key={crit.id} className="flex gap-2">
                                                 <input className="flex-1 p-2 bg-surface-container-lowest border border-outline-variant rounded-md text-sm outline-none focus:border-primary text-on-surface" placeholder="Description du critère (ex: Identification correcte...)" value={crit.text} onChange={e => { const n = [...stagedQuestions]; const crits = [...(n[idx].criteria || [])]; crits[cIdx].text = e.target.value; n[idx].criteria = crits; setStagedQuestions(n); }} />
                                                 <input type="number" className="w-20 p-2 bg-surface-container-lowest border border-outline-variant rounded-md text-sm outline-none focus:border-primary text-on-surface text-center" placeholder="Points" value={crit.points} onChange={e => { const n = [...stagedQuestions]; const crits = [...(n[idx].criteria || [])]; crits[cIdx].points = parseFloat(e.target.value) || 0; n[idx].criteria = crits; setStagedQuestions(n); }} />
                                                 <button onClick={() => { const n = [...stagedQuestions]; const crits = [...(n[idx].criteria || [])]; crits.splice(cIdx, 1); n[idx].criteria = crits; setStagedQuestions(n); }} className="text-on-surface-variant hover:text-error p-2"><span className="material-symbols-outlined text-[18px]">delete</span></button>
                                               </div>
                                             ))}
                                             <button onClick={() => { const n = [...stagedQuestions]; n[idx].criteria = [...(n[idx].criteria || []), { id: generateId(), text: '', points: 1 }]; setStagedQuestions(n); }} className="text-sm font-title-sm text-green-600 flex items-center gap-1 hover:text-green-700 px-2 py-1 mt-2 rounded transition-colors"><span className="material-symbols-outlined text-[16px]">add</span> Ajouter un critère</button>
                                           </div>
                                         </div>

                                      </div>
                                   </div>
                               </div>
                            ))}
                            
                            <button onClick={() => setStagedQuestions([...stagedQuestions, { id: generateId(), number: `${stagedQuestions.length + 1}`, text: '', type: QuestionType.TEXT, maxPoints: 2, correctAnswer: '', options: [] }])} className="w-full py-6 border-2 border-dashed border-outline-variant rounded-xl text-secondary font-title-sm flex flex-col items-center justify-center hover:border-primary hover:text-primary transition-colors bg-surface-container-lowest hover:bg-primary/5">
                               <span className="material-symbols-outlined text-[24px] mb-2">add_circle</span>
                               Ajouter une question manuellement
                            </button>
                         </div>

                      </div>
                    </div>
                  </div>
                </div>
              </div>
            )}

            {currentView === AppView.STUDENTS && (
              <div className="space-y-8 animate-in fade-in h-full flex flex-col">
                  
                <div className="flex justify-between items-end mb-gutter shrink-0">
                  <div>
                    <h1 className="font-headline-md text-headline-md text-on-surface mb-2">Gestion des Candidats</h1>
                    <p className="font-body-md text-body-md text-on-surface-variant">Importez vos listes d'étudiants et suivez l'avancement des notations.</p>
                  </div>
                  <div className="flex flex-col items-end gap-2">
                    <div className="flex gap-3">
                      <button onClick={exportGlobalGradesExcel} className="flex items-center gap-2 px-4 py-2 bg-surface-container-lowest border border-outline-variant rounded-lg text-on-surface font-title-sm text-sm hover:bg-surface-container-low transition-colors shadow-sm">
                        <span className="material-symbols-outlined text-secondary text-sm">table_view</span>
                        Export Excel
                      </button>
                      <button onClick={exportGlobalGradesCSV} className="flex items-center gap-2 px-4 py-2 bg-surface-container-lowest border border-outline-variant rounded-lg text-on-surface font-title-sm text-sm hover:bg-surface-container-low transition-colors shadow-sm">
                        <span className="material-symbols-outlined text-secondary text-sm">description</span>
                        Export CSV
                      </button>
                      <button onClick={exportAllStudentsPDFZipped} className="flex items-center gap-2 px-4 py-2 bg-surface-container-lowest border border-outline-variant rounded-lg text-on-surface font-title-sm text-sm hover:bg-surface-container-low transition-colors shadow-sm">
                        <span className="material-symbols-outlined text-secondary text-sm">folder_zip</span>
                        Export Tous (PDF/Zip)
                      </button>
                      <input type="file" ref={fileStudentImportRef} className="hidden" accept=".txt,.csv" onChange={importStudentList} />
                    </div>
                    <label className="flex items-center gap-2 text-sm text-on-surface-variant cursor-pointer">
                      <input type="checkbox" checked={includeScansInExport} onChange={e => setIncludeScansInExport(e.target.checked)} className="rounded border-outline text-primary focus:ring-primary h-4 w-4" />
                      Inclure les copies scannées dans les PDF
                    </label>
                  </div>
                </div>

                <div className="grid grid-cols-12 gap-gutter flex-1 min-h-0">
                  {/* Importation Section (Bento Block) */}
                  <div className="col-span-12 lg:col-span-4 bg-surface-container-lowest border border-outline-variant rounded-xl p-6 shadow-sm flex flex-col h-full">
                    <div className="flex items-center justify-between mb-6">
                      <h2 className="font-title-sm text-title-sm text-on-surface flex items-center gap-2">
                        <span className="material-symbols-outlined text-primary">upload_file</span>
                        Importation des Candidats
                      </h2>
                    </div>

                    <div className="flex p-1 bg-surface-container rounded-lg mb-6 shrink-0">
                      <button onClick={() => { setIsBulkAddingStudent(false); setIsAddingStudent(false); }} className={`flex-1 py-1.5 text-xs font-title-sm transition-all ${!isBulkAddingStudent && !isAddingStudent ? 'bg-surface-container-lowest shadow text-on-surface rounded-DEFAULT' : 'text-on-surface-variant hover:text-on-surface'}`}>CSV / TXT</button>
                      <button onClick={() => { setIsBulkAddingStudent(true); setIsAddingStudent(false); }} className={`flex-1 py-1.5 text-xs font-title-sm transition-all ${isBulkAddingStudent ? 'bg-surface-container-lowest shadow text-on-surface rounded-DEFAULT' : 'text-on-surface-variant hover:text-on-surface'}`}>Saisie Liste</button>
                      <button onClick={() => { setIsAddingStudent(true); setIsBulkAddingStudent(false); }} className={`flex-1 py-1.5 text-xs font-title-sm transition-all ${isAddingStudent ? 'bg-surface-container-lowest shadow text-on-surface rounded-DEFAULT' : 'text-on-surface-variant hover:text-on-surface'}`}>Unique</button>
                    </div>

                    {!isBulkAddingStudent && !isAddingStudent && (
                      <div onClick={() => fileStudentImportRef.current?.click()} className="flex-1 border-2 border-dashed border-outline-variant rounded-lg bg-surface-bright flex flex-col items-center justify-center p-8 text-center hover:border-primary hover:bg-primary-fixed/20 transition-colors cursor-pointer group">
                        <div className="w-12 h-12 rounded-full bg-surface-container flex items-center justify-center mb-4 group-hover:bg-primary-fixed transition-colors">
                          <span className="material-symbols-outlined text-secondary group-hover:text-primary transition-colors">cloud_upload</span>
                        </div>
                        <p className="font-body-md text-body-md text-on-surface font-medium mb-1">Glissez votre fichier ici</p>
                        <p className="font-body-md text-xs text-on-surface-variant mb-4">Format .csv ou .txt accepté</p>
                        <button className="px-4 py-2 border border-outline-variant text-on-surface text-xs font-title-sm rounded-lg hover:bg-surface-container transition-colors">
                            Parcourir les fichiers
                        </button>
                      </div>
                    )}
                    
                    {isBulkAddingStudent && (
                      <div className="flex-1 flex flex-col gap-4">
                        <textarea 
                          className="flex-1 p-4 border border-outline-variant rounded-lg bg-surface-bright font-body-md text-sm text-on-surface focus:border-primary focus:ring-1 focus:ring-primary resize-none" 
                          placeholder="Jean Dupont&#10;Marie Curie&#10;Albert Einstein"
                          value={bulkStudentNames}
                          onChange={e => setBulkStudentNames(e.target.value)}
                        />
                        <button onClick={handleBulkAddStudents} disabled={!bulkStudentNames.trim()} className="w-full bg-primary text-on-primary py-2 rounded-lg font-title-sm text-sm disabled:opacity-50 hover:bg-primary-container hover:text-on-primary-container transition-colors">Ajouter la liste</button>
                      </div>
                    )}

                    {isAddingStudent && (
                      <div className="flex-1 flex flex-col gap-4">
                        <div className="space-y-2">
                           <label className="font-label-caps text-label-caps text-on-surface-variant">Nom du candidat</label>
                           <input 
                             type="text"
                             className="w-full p-3 border border-outline-variant rounded-lg font-body-md text-sm text-on-surface focus:border-primary focus:ring-1 focus:ring-primary outline-none"
                             placeholder="Ex: Jean Dupont"
                             value={newStudentName}
                             onChange={e => setNewStudentName(e.target.value)}
                             onKeyDown={e => e.key === 'Enter' && handleAddStudent()}
                           />
                        </div>
                        <button onClick={handleAddStudent} disabled={!newStudentName.trim()} className="w-full bg-primary text-on-primary py-2 rounded-lg font-title-sm text-sm disabled:opacity-50 mt-auto hover:bg-primary-container hover:text-on-primary-container transition-colors">Ajouter l'étudiant</button>
                      </div>
                    )}
                  </div>

                  {/* Grille de Notation Section */}
                  <div className="col-span-12 lg:col-span-8 flex flex-col h-full min-h-0">
                    <div className="flex items-center justify-between mb-4 shrink-0">
                      <h2 className="font-title-sm text-title-sm text-on-surface">Grille de notation ({students.length} inscrits)</h2>
                      <div className="flex gap-2">
                        <span className="px-3 py-1 bg-secondary-fixed text-on-secondary-fixed-variant rounded-full font-label-caps text-label-caps flex items-center gap-1 border border-secondary-fixed-dim">
                          <span className="w-2 h-2 rounded-full bg-primary block"></span>
                          {students.filter(s => submissions.some(sub => sub.studentId === s.id && sub.status === 'graded')).length} Corrigés
                        </span>
                        <span className="px-3 py-1 bg-surface-variant text-on-surface-variant rounded-full font-label-caps text-label-caps flex items-center gap-1 border border-outline-variant">
                          <span className="w-2 h-2 rounded-full bg-outline block"></span>
                          {students.filter(s => !submissions.some(sub => sub.studentId === s.id && sub.status === 'graded')).length} En attente
                        </span>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4 auto-rows-max overflow-y-auto pr-2 grading-scroll" style={{ maxHeight: 'calc(100vh - 240px)' }}>
                      {students.map(s => {
                        const validSubmissions = submissions.filter(sub => sub.studentId === s.id && sub.status === 'graded' && exercises.some(ex => ex.id === sub.exerciseId));
                        const totalScore = validSubmissions.reduce((acc, sub) => acc + getSubmissionScore(sub), 0);
                        const totalMax = exercises.reduce((acc, ex) => acc + ex.questions.reduce((qAcc, q) => qAcc + q.maxPoints, 0), 0);
                        const isGraded = validSubmissions.length > 0;
                        const needsReview = validSubmissions.some(sub => sub.adjustedScore === undefined && Object.entries(sub.results).some(([qId, r]) => {
                            const q = exercises.find(e => e.id === sub.exerciseId)?.questions.find(qy => qy.id === qId);
                            return q && (r as GradingResult).score < q.maxPoints / 2;
                        }));
                        
                        return (
                          <div key={s.id} onClick={(e) => { 
                             if ((e.target as HTMLElement).tagName.toLowerCase() === 'input' || (e.target as HTMLElement).tagName.toLowerCase() === 'button') return;
                             setSelectedStudentForGrading(s.id); 
                             setCurrentView(AppView.GRADING); 
                          }} className={`bg-surface-container-lowest border border-outline-variant rounded-xl p-5 hover:border-outline transition-colors group cursor-pointer relative overflow-hidden flex flex-col justify-between ${!isGraded ? 'opacity-80' : ''}`}>
                            {needsReview && (
                               <div className="absolute top-0 right-0 w-8 h-8 bg-error/10 flex items-start justify-end p-1 rounded-bl-xl">
                                  <span className="w-2 h-2 rounded-full bg-error"></span>
                               </div>
                            )}
                            <div className="flex justify-between items-start mb-4">
                              <div className="flex items-center gap-3">
                                <div className="w-10 h-10 rounded-full bg-surface-container border border-surface-variant flex items-center justify-center overflow-hidden shrink-0">
                                  <span className="font-title-sm text-on-surface-variant">{s.name.split(' ').map(n=>n[0]).join('').substring(0, 2).toUpperCase()}</span>
                                </div>
                                <div className="overflow-hidden">
                                  <h3 className="font-title-sm text-on-surface text-sm truncate">{s.name}</h3>
                                  <p className="font-body-md text-xs text-on-surface-variant truncate">ID: {s.id}</p>
                                </div>
                              </div>
                              {isGraded ? (
                                needsReview ? (
                                    <span className="px-2 py-1 bg-surface-variant text-on-surface-variant rounded-DEFAULT font-label-caps text-[10px] flex items-center gap-1 shrink-0 mr-4">
                                      <span className="material-symbols-outlined text-[12px]">edit</span> Révision req.
                                    </span>
                                ) : (
                                    <span className="px-2 py-1 bg-secondary-fixed text-on-secondary-fixed-variant rounded-DEFAULT font-label-caps text-[10px] flex items-center gap-1 shrink-0">
                                      <span className="material-symbols-outlined text-[12px]">done_all</span> Noté
                                    </span>
                                )
                              ) : (
                                  <span className="px-2 py-1 bg-surface-variant text-on-surface-variant rounded-DEFAULT font-label-caps text-[10px] flex items-center gap-1 shrink-0">
                                    <span className="material-symbols-outlined text-[12px]">pending</span> En attente
                                  </span>
                              )}
                            </div>
                            
                            <div className="flex items-end gap-2 mb-4 pb-4 border-b border-surface-variant">
                              {isGraded ? (
                                 <span className="font-display-lg text-3xl font-bold text-primary">{totalScore.toFixed(1)}</span>
                              ) : (
                                 <div className="flex items-center gap-3 w-full">
                                    <div className="w-full bg-surface-container rounded-full h-1.5 flex-1">
                                       <div className="bg-outline w-1/3 h-1.5 rounded-full"></div>
                                    </div>
                                    <span className="font-body-md text-xs text-on-surface-variant whitespace-nowrap">IA en cours</span>
                                 </div>
                              )}
                              {isGraded && <span className="font-body-md text-sm text-on-surface-variant mb-1">/ {totalMax}</span>}
                              
                              <div className="ml-auto opacity-0 group-hover:opacity-100 transition-opacity flex items-center gap-1">
                                {isGraded && (
                                  <button onClick={(e) => { e.stopPropagation(); downloadStudentGlobalPDF(s); }} className="text-secondary hover:text-primary transition-colors p-1" title="Télécharger le bilan PDF">
                                    <span className="material-symbols-outlined text-[18px]">download</span>
                                  </button>
                                )}
                                <button onClick={(e) => { e.stopPropagation(); setStudents(students.filter(x => x.id !== s.id)); }} className="text-secondary hover:text-error transition-colors p-1" title="Supprimer l'étudiant">
                                  <Trash2 className="w-4 h-4" />
                                </button>
                              </div>
                            </div>
                            
                            <div className={`space-y-2 ${!isGraded ? 'opacity-50' : ''}`}>
                               {exercises.map(ex => {
                                  const sub = validSubmissions.find(sub => sub.exerciseId === ex.id);
                                  const exScore = sub ? getSubmissionScore(sub) : null;
                                  const exMax = ex.questions.reduce((a, q) => a + q.maxPoints, 0);
                                  const isEditingThis = editingAdjustedScore?.sId === s.id && editingAdjustedScore?.eId === ex.id;
                                  return (
                                    <div key={ex.id} className="flex flex-col text-xs font-code-grading">
                                        <div className="flex justify-between items-center group/edit">
                                          <span className="text-on-surface-variant truncate pr-2 flex-1" title={ex.title}>{ex.title}</span>
                                          {isEditingThis ? (
                                            <div className="flex items-center gap-1 shrink-0">
                                              <input 
                                                type="number" step="0.5" 
                                                className="w-12 bg-white border border-primary rounded p-1 text-center text-xs outline-none focus:ring-1 focus:ring-primary" 
                                                value={tempExScore} 
                                                onChange={e => setTempExScore(parseFloat(e.target.value) || 0)} 
                                                autoFocus
                                                onKeyDown={e => {
                                                  if (e.key === 'Enter') {
                                                    setSubmissions(prev => prev.map(p => p.id === sub?.id ? { ...p, adjustedScore: tempExScore } : p));
                                                    setEditingAdjustedScore(null);
                                                  } else if (e.key === 'Escape') setEditingAdjustedScore(null);
                                                }}
                                              />
                                              <button onClick={(eo) => {
                                                  eo.stopPropagation();
                                                  setSubmissions(prev => prev.map(p => p.id === sub?.id ? { ...p, adjustedScore: tempExScore } : p));
                                                  setEditingAdjustedScore(null);
                                              }} className="text-green-600 hover:text-green-700 p-0.5"><Check className="w-3 h-3" /></button>
                                              <button onClick={(eo) => { eo.stopPropagation(); setEditingAdjustedScore(null); }} className="text-red-500 hover:text-red-600 p-0.5"><X className="w-3 h-3" /></button>
                                            </div>
                                          ) : (
                                            <div className="flex items-center gap-2">
                                              <span className="text-on-surface font-medium">{exScore !== null ? exScore.toFixed(1) : '--'}/{exMax}</span>
                                              {sub && (
                                                  <button onClick={(eo) => {
                                                      eo.stopPropagation();
                                                      setTempExScore(exScore || 0);
                                                      setEditingAdjustedScore({ sId: s.id, eId: ex.id });
                                                  }} className="opacity-0 group-hover/edit:opacity-100 text-primary hover:bg-primary-fixed rounded p-0.5"><Edit2 className="w-3 h-3" /></button>
                                              )}
                                            </div>
                                          )}
                                        </div>
                                    </div>
                                  );
                               })}
                            </div>
                          </div>
                        );
                      })}
                      {students.length === 0 && <div className="col-span-full p-12 text-center text-on-surface-variant border-2 border-dashed border-outline-variant rounded-xl border-surface-container-high bg-surface-container-lowest flex items-center justify-center">Aucun candidat importé.</div>}
                    </div>
                  </div>
                </div>
              </div>
            )}

            {currentView === AppView.GRADING && (
              <GradingSession exercises={exercises} students={students} submissions={submissions} setSubmissions={setSubmissions} projectName={projectName} initialStudentId={selectedStudentForGrading} />
            )}

            {isResettingProject && (
              <div className="fixed inset-0 bg-slate-900/50 backdrop-blur-sm flex items-center justify-center z-[60] p-4 animate-in fade-in duration-200">
                <div className="bg-white rounded-2xl shadow-2xl w-full max-w-md p-6 space-y-6 transform transition-all scale-100">
                  <h3 className="text-xl font-bold text-slate-900">Nouvelle Session</h3>
                  <p className="text-sm text-slate-500">
                    Voulez-vous démarrer un nouveau projet de correction ? Toutes les données actuelles (sujets, étudiants, copies) seront effacées.
                  </p>
                  <div className="space-y-4">
                    <Input 
                      label="Nom du nouveau projet"
                      autoFocus
                      placeholder="Ex: Math Juin 2024" 
                      value={newProjectName} 
                      onChange={e => setNewProjectName(e.target.value)}
                      onKeyDown={e => {
                          if(e.key === 'Enter') handleConfirmReset();
                          if(e.key === 'Escape') setIsResettingProject(false);
                      }}
                    />
                  </div>
                  <div className="flex gap-3 justify-end">
                    <Button variant="ghost" onClick={() => setIsResettingProject(false)}>Annuler</Button>
                    <Button variant="primary" disabled={!newProjectName.trim()} onClick={handleConfirmReset}>Démarrer</Button>
                  </div>
                </div>
              </div>
            )}
          </div>
        </main>
      </div>
    </div>
  );
};

// --- Grading Session Subcomponent ---

const GradingSession = ({ exercises, students, submissions, setSubmissions, projectName, initialStudentId }: { exercises: Exercise[], students: Student[], submissions: Submission[], setSubmissions: React.Dispatch<any>, projectName: string, initialStudentId?: string | null }) => {
  const [sId, setSId] = useState(initialStudentId || students[0]?.id || '');
  const [eId, setEId] = useState(exercises[0]?.id || '');
  const [isProcessing, setIsProcessing] = useState(false);
  const [activeImageIdx, setActiveImageIdx] = useState(0);
  const fileRef = useRef<HTMLInputElement>(null);

  // État pour la modification manuelle
  const [editingResultId, setEditingResultId] = useState<string | null>(null);
  const [tempScore, setTempScore] = useState<number>(0);
  const [tempFeedback, setTempFeedback] = useState<string>('');

  const selectedEx = useMemo(() => exercises.find(e => e.id === eId), [exercises, eId]);

  // Find existing or virtual submission (for shared images across exercises of same student)
  const sub = useMemo(() => {
    const existing = submissions.find(s => s.studentId === sId && s.exerciseId === eId);
    if (existing) return existing;

    const recent = [...submissions].reverse().find(s => s.studentId === sId && s.imageUrls && s.imageUrls.length > 0);
    if (recent) {
      return {
        id: 'virtual',
        studentId: sId,
        exerciseId: eId,
        imageUrls: [...recent.imageUrls],
        rotations: [...(recent.rotations || [])],
        results: {},
        status: 'pending' as const
      };
    }

    return undefined;
  }, [submissions, sId, eId]);

  useEffect(() => {
    if (initialStudentId) {
      setSId(initialStudentId);
    }
  }, [initialStudentId]);

  useEffect(() => { setActiveImageIdx(0); setEditingResultId(null); }, [sId, eId]);

  // Generic helper to update the submission (solidifying the virtual one if needed)
  const updateSubmission = (updater: (urls: string[], rots: number[]) => { urls: string[], rots: number[] }) => {
     setSubmissions((prev: Submission[]) => {
        const existIdx = prev.findIndex(s => s.studentId === sId && s.exerciseId === eId);
        const baseUrls = existIdx >= 0 ? prev[existIdx].imageUrls : sub?.imageUrls || [];
        const baseRots = existIdx >= 0 ? prev[existIdx].rotations : sub?.rotations || [];
        
        const { urls: nextUrls, rots: nextRots } = updater(baseUrls, baseRots || Array(baseUrls.length).fill(0));
        
        if (existIdx >= 0) {
           const c = [...prev];
           c[existIdx] = { ...c[existIdx], imageUrls: nextUrls, rotations: nextRots, results: {}, status: 'pending' };
           return c;
        } else {
           return [...prev, { id: generateId(), studentId: sId, exerciseId: eId, imageUrls: nextUrls, rotations: nextRots, results: {}, status: 'pending' }];
        }
     });
  };

  const removeAll = () => {
    if (confirm("Confirmer la suppression de TOUTES les pages pour cet élève ?")) {
      updateSubmission(() => ({ urls: [], rots: [] }));
      setActiveImageIdx(0);
    }
  };

  const removeOne = (idx: number) => {
    updateSubmission((urls, rots) => {
        const n = [...urls]; n.splice(idx, 1);
        const r = [...rots]; r.splice(idx, 1);
        return { urls: n, rots: r };
    });
    setActiveImageIdx(prev => { 
        const currentCount = sub?.imageUrls?.length || 0; 
        if (prev >= currentCount - 1) return Math.max(0, currentCount - 2); 
        return prev; 
    });
  };

  const rotatePage = (idx: number, direction: 'left' | 'right') => {
    updateSubmission((urls, rots) => {
        const newRots = [...rots];
        const cur = newRots[idx] || 0;
        newRots[idx] = direction === 'right' ? (cur + 90) % 360 : (cur - 90 + 360) % 360;
        return { urls: [...urls], rots: newRots };
    });
  };

  const movePage = (idx: number, direction: 'prev' | 'next') => {
    updateSubmission((urls, rots) => {
        const nextUrls = [...urls];
        const nextRots = [...rots];
        const targetIdx = direction === 'prev' ? idx - 1 : idx + 1;
        if (targetIdx >= 0 && targetIdx < nextUrls.length) {
          [nextUrls[idx], nextUrls[targetIdx]] = [nextUrls[targetIdx], nextUrls[idx]];
          [nextRots[idx], nextRots[targetIdx]] = [nextRots[targetIdx], nextRots[idx]];
          if (activeImageIdx === idx) setActiveImageIdx(targetIdx);
          else if (activeImageIdx === targetIdx) setActiveImageIdx(idx);
        }
        return { urls: nextUrls, rots: nextRots };
    });
  };

  const handleUpdateResult = (qId: string) => {
    setSubmissions((prev: Submission[]) => prev.map(s => {
        if (s.studentId === sId && s.exerciseId === eId) {
          const updatedResults = { ...s.results };
          if (updatedResults[qId]) {
            updatedResults[qId] = { ...updatedResults[qId], score: tempScore, feedback: tempFeedback };
          }
          return { ...s, results: updatedResults };
        }
        return s;
    }));
    setEditingResultId(null);
  };

  const exportStudentPDF = () => {
    const student = students.find(s => s.id === sId);
    if (!student || !sub || !selectedEx) return;
    const doc = new jsPDF();
    const pageWidth = doc.internal.pageSize.getWidth();
    const pageHeight = doc.internal.pageSize.getHeight();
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

    const pageCount = (doc as any).internal.getNumberOfPages();
    const diagonalAngle = (Math.atan2(pageHeight, pageWidth) * 180) / Math.PI;
    for (let i = 1; i <= pageCount; i++) {
      doc.setPage(i); doc.saveGraphicsState();
      doc.setFontSize(80); doc.setTextColor(200, 200, 200);
      doc.text("Dr. C. Sedrati", pageWidth / 2, pageHeight / 2, { align: 'center', angle: -diagonalAngle });
      doc.restoreGraphicsState();
    }
    doc.save(`${student.name.replace(/\s+/g, '_')}_${selectedEx.title.replace(/\s+/g, '_')}.pdf`);
  };

  return (
    <div className="flex flex-col lg:flex-row gap-gutter h-full min-h-0 w-full pb-4">
       {/* Left sidebar: Options & Pages */}
       <div className="w-full lg:w-[340px] bg-surface-container-lowest border border-outline-variant rounded-xl p-5 flex flex-col gap-5 shrink-0 overflow-hidden min-h-0">
          <div className="flex justify-between items-center shrink-0">
             <label className="font-label-caps text-label-caps text-secondary uppercase">Configuration</label>
          </div>
          
          <div className="shrink-0 space-y-4 border-b border-outline-variant pb-5">
             <div className="space-y-1.5">
                <label className="font-label-caps text-label-caps text-on-surface-variant uppercase ml-1">Candidat</label>
                <div className="relative">
                   <select value={sId} onChange={e => setSId(e.target.value)} className="w-full p-3 bg-surface-container-low border border-outline-variant rounded-lg text-sm font-title-sm text-on-surface outline-none cursor-pointer hover:border-primary focus:border-primary focus:ring-1 focus:ring-primary transition-colors appearance-none pr-10">
                     {students.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
                   </select>
                   <span className="material-symbols-outlined absolute right-3 top-1/2 -translate-y-1/2 text-on-surface-variant pointer-events-none">expand_more</span>
                </div>
             </div>
             <div className="space-y-1.5">
                <label className="font-label-caps text-label-caps text-on-surface-variant uppercase ml-1">Sujet</label>
                <div className="relative">
                   <select value={eId} onChange={e => setEId(e.target.value)} className="w-full p-3 bg-surface-container-low border border-outline-variant rounded-lg text-sm font-title-sm text-on-surface outline-none cursor-pointer hover:border-primary focus:border-primary focus:ring-1 focus:ring-primary transition-colors appearance-none pr-10">
                     {exercises.map(e => <option key={e.id} value={e.id}>{e.title}</option>)}
                   </select>
                   <span className="material-symbols-outlined absolute right-3 top-1/2 -translate-y-1/2 text-on-surface-variant pointer-events-none">expand_more</span>
                </div>
             </div>
          </div>
          
          <button onClick={exportStudentPDF} disabled={!sub || sub.status !== 'graded'} className="w-full flex items-center justify-center gap-2 bg-secondary-container text-on-secondary-container py-2.5 rounded-lg border border-secondary/20 hover:brightness-95 transition-all font-title-sm text-sm shrink-0 disabled:opacity-50">
             <span className="material-symbols-outlined text-[18px]">picture_as_pdf</span> 
             Export PDF Individuel
          </button>

          <div className="flex-1 overflow-y-auto space-y-3 min-h-0 grading-scroll">
             <div className="flex justify-between items-center sticky top-0 bg-surface-container-lowest z-10 py-1">
                <label className="font-label-caps text-label-caps text-secondary uppercase">Pages ({sub?.imageUrls?.length || 0})</label>
                {sub?.imageUrls?.length ? <button onClick={removeAll} className="font-label-caps text-[10px] text-error hover:underline uppercase">Vider tout</button> : null}
             </div>
             
             <div className="grid grid-cols-2 gap-3">
                {sub?.imageUrls?.map((u, i) => (
                  <div key={i} className={`relative group aspect-[1/1.4] rounded-lg border-2 overflow-hidden cursor-pointer transition-all ${activeImageIdx === i ? 'border-primary ring-2 ring-primary/20' : 'border-outline-variant hover:border-outline'}`} onClick={() => setActiveImageIdx(i)}>
                    <img src={u} className="w-full h-full object-cover bg-surface-container" style={{ transform: `rotate(${(sub.rotations || [])[i] || 0}deg)` }} />
                    
                    {/* Delete overlay button */}
                    <button onClick={e => { e.stopPropagation(); removeOne(i); }} className="absolute py-0.5 px-1 top-1.5 right-1.5 bg-surface-container-highest/90 hover:bg-error hover:text-on-error hover:border-error rounded text-on-surface-variant border border-outline-variant shadow-sm opacity-0 group-hover:opacity-100 transition-all">
                       <span className="material-symbols-outlined text-[14px]">close</span>
                    </button>
                    
                    {/* Floating tools at bottom */}
                    <div className="absolute bottom-1.5 left-1.5 right-1.5 flex justify-center gap-1 opacity-0 group-hover:opacity-100 transition-all">
                       <button onClick={e => { e.stopPropagation(); rotatePage(i, 'left'); }} className="bg-surface-container-highest/90 hover:bg-surface border border-outline-variant p-1 rounded-md shadow-sm text-on-surface">
                          <span className="material-symbols-outlined text-[14px]">rotate_left</span>
                       </button>
                       {i > 0 && <button onClick={e => { e.stopPropagation(); movePage(i, 'prev'); }} className="bg-surface-container-highest/90 hover:bg-surface border border-outline-variant p-1 rounded-md shadow-sm text-on-surface">
                          <span className="material-symbols-outlined text-[14px]">chevron_left</span>
                       </button>}
                       {i < sub.imageUrls.length - 1 && <button onClick={e => { e.stopPropagation(); movePage(i, 'next'); }} className="bg-surface-container-highest/90 hover:bg-surface border border-outline-variant p-1 rounded-md shadow-sm text-on-surface">
                          <span className="material-symbols-outlined text-[14px]">chevron_right</span>
                       </button>}
                    </div>
                  </div>
                ))}
                
                <button onClick={() => fileRef.current?.click()} className="aspect-[1/1.4] rounded-lg border-2 border-dashed border-outline-variant flex flex-col items-center justify-center text-on-surface-variant hover:border-primary hover:bg-primary/5 transition-colors group bg-surface-container-lowest">
                   <span className="material-symbols-outlined text-[24px] mb-1 group-hover:text-primary transition-colors">add_photo_alternate</span>
                   <span className="font-label-caps text-[10px] uppercase tracking-wider group-hover:text-primary transition-colors">Ajouter</span>
                </button>
             </div>
          </div>
          
          <div className="space-y-3 shrink-0 pt-4 border-t border-outline-variant">
            <button className="w-full flex items-center justify-center gap-2 py-3 rounded-lg border border-primary/30 text-primary font-title-sm text-sm hover:bg-primary/5 transition-colors disabled:opacity-50 shadow-sm" isLoading={isProcessing} disabled={!sub?.imageUrls?.length} onClick={async () => {
               setIsProcessing(true);
               try { 
                 const r = await gradeExercise(selectedEx!, sub!.imageUrls); 
                 setSubmissions((prev: Submission[]) => {
                   const existIdx = prev.findIndex(s => s.studentId === sId && s.exerciseId === eId);
                   if (existIdx >= 0) {
                     const c = [...prev];
                     c[existIdx] = { ...c[existIdx], results: r, status: 'graded' };
                     return c;
                   } else {
                     return [...prev, { id: generateId(), studentId: sId, exerciseId: eId, imageUrls: sub!.imageUrls, rotations: sub!.rotations, results: r, status: 'graded' }];
                   }
                 });
               } catch (err: any) { alert("Erreur : " + (err.message || "Erreur réseau ou Quota API.")); } finally { setIsProcessing(false); }
            }}>
               <span className="material-symbols-outlined text-[18px]">rule</span> 
               Corriger ce sujet
            </button>

            <button className="w-full flex items-center justify-center gap-2 py-3.5 rounded-lg bg-primary text-on-primary font-title-sm text-sm hover:bg-primary-container hover:text-on-primary-container transition-colors disabled:opacity-50 shadow-sm disabled:cursor-not-allowed" isLoading={isProcessing} disabled={!sub?.imageUrls?.length} onClick={async () => {
             setIsProcessing(true);
             try { 
               const imageUrls = sub!.imageUrls;
               const rotations = sub!.rotations;
               
               // Grade sequentially to avoid parallel throttling / quota issues
               const results = [];
               let quotaErrorMsg = "";
               for (const ex of exercises) {
                 try {
                   const r = await gradeExercise(ex, imageUrls);
                   results.push({ exerciseId: ex.id, results: r });
                 } catch (err: any) {
                   console.error(`Failed to grade exercise ${ex.id}:`, err);
                   results.push({ exerciseId: ex.id, results: null });
                   // Si c'est une erreur de quota, on s'arrête mais on sauvegarde ce qui est déjà fait
                   const msg = (err.message || "").toLowerCase();
                   if (msg.includes('quota') || msg.includes('429') || msg.includes('exhausted') || msg.includes('limit') || msg.includes('503') || msg.includes('overloaded')) {
                     quotaErrorMsg = err.message;
                     break;
                   }
                 }
               }

               setSubmissions((prev: Submission[]) => {
                 let next = [...prev];
                 exercises.forEach(ex => {
                   const rInfo = results.find(res => res.exerciseId === ex.id);
                   if (!rInfo || !rInfo.results) return; // Skip if grading failed for this exercise
                   
                   const r = rInfo.results;
                   const existIdx = next.findIndex(s => s.studentId === sId && s.exerciseId === ex.id);
                   if (existIdx >= 0) {
                     next[existIdx] = { ...next[existIdx], results: r, status: 'graded', imageUrls, rotations };
                   } else {
                     next.push({ id: generateId(), studentId: sId, exerciseId: ex.id, imageUrls, rotations, results: r, status: 'graded' });
                   }
                 });
                 return next;
               });
               
               if (quotaErrorMsg) {
                 alert(`Correction partielle car le Quota API est atteint. Attendez un peu puis corrigez le reste : ${quotaErrorMsg}`);
               }
             } catch (err: any) { alert("Erreur : " + (err.message || "Erreur générale lors de la correction. Vérifiez votre Quota API ou connexion réseau.")); } finally { setIsProcessing(false); }
          }}>
             <span className="material-symbols-outlined text-[18px]">magic_button</span> 
             Corriger tout ({exercises.length})
          </button>
          </div>
          <input type="file" ref={fileRef} className="hidden" accept="image/*,.pdf" multiple onChange={async e => {
             const files = e.target.files; if (!files) return;
             setIsProcessing(true);
             try {
               const newUrls: string[] = [];
               for (let i=0; i<files.length; i++) { 
                 const file = files[i];
                 if (file.type === 'application/pdf' || file.name.endsWith('.pdf')) {
                    const pdfImages = await getImagesFromPdf(file);
                    for (const imgUrl of pdfImages) {
                       newUrls.push(imgUrl);
                    }
                 } else {
                    const compressed = await compressImage(await new Promise<string>(r => { 
                       const f = new FileReader(); f.onloadend = () => r(f.result as string); f.readAsDataURL(file); 
                    })); 
                    newUrls.push(compressed); 
                 }
               }
               updateSubmission((urls, rots) => {
                   return {
                       urls: [...urls, ...newUrls],
                       rots: [...rots, ...Array(newUrls.length).fill(0)]
                   };
               });
             } catch (err) {
               console.error(err);
               alert("Erreur lors de l'importation. Assurez-vous que le fichier est valide.");
             } finally {
               setIsProcessing(false);
             }
             e.target.value = '';
          }} />
       </div>

       {/* Right pane / main workspace */}
       <div className="flex-1 bg-surface-container-lowest border border-outline-variant rounded-xl flex flex-col md:flex-row overflow-hidden shadow-sm relative min-h-0">
          <div className="flex-1 relative flex items-center justify-center p-4 min-h-0 bg-surface-container bg-opacity-30">
             {sub?.imageUrls?.[activeImageIdx] ? ( 
               <div className="relative w-full h-full flex items-center justify-center p-4">
                 <img src={sub.imageUrls[activeImageIdx]} className="max-h-full max-w-full object-contain rounded-lg shadow border border-outline-variant transition-transform bg-white" style={{ transform: `rotate(${(sub.rotations || [])[activeImageIdx] || 0}deg)` }} />
                 {/* Top action bar over image */}
                 <div className="absolute top-6 right-6 flex gap-2">
                    <button onClick={() => rotatePage(activeImageIdx, 'left')} className="p-2.5 bg-surface-container-highest/80 hover:bg-surface-container-highest text-on-surface rounded-full backdrop-blur transition-all shadow border border-outline-variant"><span className="material-symbols-outlined text-[20px] block">rotate_left</span></button>
                    <button onClick={() => rotatePage(activeImageIdx, 'right')} className="p-2.5 bg-surface-container-highest/80 hover:bg-surface-container-highest text-on-surface rounded-full backdrop-blur transition-all shadow border border-outline-variant"><span className="material-symbols-outlined text-[20px] block">rotate_right</span></button>
                 </div>
               </div>
             ) : (
               <div className="text-secondary flex flex-col items-center gap-3 opacity-40">
                  <span className="material-symbols-outlined text-6xl">photo_library</span>
                  <p className="font-label-caps text-xs uppercase tracking-widest">Aucune page</p>
               </div>
             )}
             
             {isProcessing && (
               <div className="absolute inset-0 bg-surface-container/60 backdrop-blur-[2px] flex flex-col items-center justify-center text-on-surface z-10 animate-in fade-in">
                 <div className="flex flex-col items-center bg-surface-container-lowest p-8 rounded-2xl border border-outline-variant shadow-lg">
                   <span className="material-symbols-outlined animate-spin text-[3rem] text-primary mb-4">progress_activity</span>
                   <p className="font-title-sm uppercase text-sm tracking-widest text-primary">Correction intelligente...</p>
                 </div>
               </div>
             )}
          </div>

          <div className="w-full md:w-[350px] lg:w-[400px] bg-surface-container-lowest border-t md:border-t-0 md:border-l border-outline-variant p-6 overflow-y-auto grading-scroll shrink-0 flex flex-col h-[50vh] md:h-auto">
             <div className="flex justify-between items-center mb-6 border-b border-outline-variant pb-4 sticky top-0 bg-surface-container-lowest z-10">
                <h4 className="font-label-caps text-xs font-bold uppercase text-secondary tracking-widest flex items-center gap-2">
                   Résultats 
                   {sub?.status === 'graded' && <span className="material-symbols-outlined text-green-600 text-[18px]">check_circle</span>}
                </h4>
             </div>
             
             {sub?.status === 'graded' ? (
                <div className="space-y-6 animate-in slide-in-from-right-4 pb-12">
                   {/* Score Box */}
                   <div className="p-6 bg-primary-container rounded-2xl text-on-primary-container shadow-sm border border-primary/20 relative overflow-hidden">
                     <div className="absolute top-0 right-0 w-32 h-32 bg-primary/10 rounded-bl-full"></div>
                     <p className="font-label-caps text-xs font-bold uppercase opacity-80 mb-1">Note globale</p>
                     <div className="flex items-baseline gap-1 mt-1">
                        <span className="font-display-lg text-4xl font-extrabold text-primary">{(Object.values(sub.results) as GradingResult[]).reduce((a, r) => a + (r.score || 0), 0).toFixed(1)}</span>
                        <span className="font-body-md text-sm opacity-60">/ {selectedEx?.questions.reduce((a, q) => a + q.maxPoints, 0)}</span>
                     </div>
                   </div>
                   
                   {/* Questions Results List */}
                   <div className="space-y-3">
                      {selectedEx?.questions.map(q => {
                         const res = sub.results[q.id] as GradingResult | undefined;
                         const isEditing = editingResultId === q.id;

                         return res ? (
                           <div 
                              key={q.id} 
                              className={`bg-surface-container-lowest p-4 rounded-xl border transition-colors ${isEditing ? 'border-primary ring-1 ring-primary shadow-sm' : 'border-outline-variant hover:border-outline cursor-pointer'}`}
                              onClick={() => { 
                                if(!isEditing && typeof res.pageIndex === 'number' && sub.imageUrls[res.pageIndex]) {
                                  setActiveImageIdx(res.pageIndex);
                                }
                              }}
                           >
                              <div className="flex justify-between items-start mb-3">
                                <button 
                                  className="font-title-sm text-sm text-primary flex items-center gap-1 hover:underline"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    if(typeof res.pageIndex === 'number' && sub.imageUrls[res.pageIndex]) setActiveImageIdx(res.pageIndex);
                                  }}
                                >
                                  Q {q.number} {typeof res.pageIndex === 'number' && sub.imageUrls.length > 1 && <span className="font-body-md text-[11px] text-on-surface-variant ml-1 bg-surface-variant px-1.5 py-0.5 rounded">Pg {res.pageIndex + 1}</span>}
                                </button>
                                
                                {isEditing ? (
                                  <div className="flex items-center gap-2">
                                    <input type="number" step="0.25" className="w-14 bg-surface-container border border-outline-variant rounded p-1 text-sm font-title-sm text-center text-primary outline-none focus:border-primary focus:ring-1 focus:ring-primary" value={tempScore} onChange={e => setTempScore(parseFloat(e.target.value) || 0)} />
                                    <span className="text-xs font-title-sm text-secondary">/ {q.maxPoints}</span>
                                  </div>
                                ) : (
                                  <div className="flex items-center gap-2">
                                    <button onClick={(e) => { e.stopPropagation(); setEditingResultId(q.id); setTempScore(res.score); setTempFeedback(res.feedback); }} className="p-1.5 bg-surface-container rounded-md border border-outline-variant text-secondary hover:text-primary hover:border-primary transition-colors shadow-sm">
                                      <span className="material-symbols-outlined text-[14px] block">edit_note</span>
                                    </button>
                                    <span className={`text-xs font-title-sm px-2 py-1 rounded-md border ${res.score >= q.maxPoints * 0.5 ? 'bg-secondary-container text-on-secondary-container border-secondary/20' : 'bg-error-container text-on-error-container border-error/20'}`}>
                                      {res.score.toFixed(1)} / {q.maxPoints}
                                    </span>
                                  </div>
                                )}
                              </div>
                              
                              <p className="font-body-md text-xs text-on-surface mb-2">{q.text}</p>
                              
                              {res.transcription && !isEditing && (
                                <div className="bg-surface-container-low p-2.5 rounded-lg border border-outline-variant mb-2 font-code-grading text-[11px] text-on-surface flex gap-2">
                                  <span className="material-symbols-outlined text-[14px] text-secondary shrink-0 pt-0.5">format_quote</span>
                                  <span>{res.transcription}</span>
                                </div>
                              )}
                              
                              {isEditing ? (
                                <div className="space-y-3 mt-4 pt-4 border-t border-outline-variant">
                                  <label className="font-label-caps text-xs text-on-surface-variant mb-1 block uppercase">Ajustement & Feedback</label>
                                  <textarea className="w-full bg-surface-container-lowest border border-outline-variant rounded-lg p-3 text-sm font-body-md text-on-surface outline-none focus:border-primary focus:ring-1 focus:ring-primary min-h-[80px] resize-none" value={tempFeedback} onChange={e => setTempFeedback(e.target.value)} placeholder="Votre commentaire..." />
                                  <div className="flex justify-end gap-2">
                                    <button onClick={(e) => { e.stopPropagation(); setEditingResultId(null); }} className="px-3 py-1.5 border border-outline-variant text-on-surface text-xs font-title-sm rounded-lg hover:bg-surface-container transition-colors">Annuler</button>
                                    <button onClick={(e) => { e.stopPropagation(); handleUpdateResult(q.id); }} className="px-3 py-1.5 bg-primary text-on-primary text-xs font-title-sm rounded-lg hover:bg-primary-container hover:text-on-primary-container transition-colors shadow-sm">Valider</button>
                                  </div>
                                </div>
                              ) : (
                                <>
                                  <div className="bg-primary/5 p-3 rounded-lg border border-primary/10 mt-2 flex items-start gap-2">
                                     <span className="material-symbols-outlined text-[16px] text-primary shrink-0 top-0.5 relative">psychology</span>
                                     <p className="font-body-md text-[11px] text-on-surface-variant leading-relaxed">{res.feedback}</p>
                                  </div>
                                </>
                              )}
                           </div>
                         ) : null;
                      })}
                   </div>
                </div>
             ) : (
               <div className="text-center py-24 text-secondary flex flex-col items-center">
                 <div className="w-16 h-16 rounded-full bg-surface-container flex items-center justify-center mb-4">
                   <span className="material-symbols-outlined text-3xl text-secondary">fact_check</span>
                 </div>
                 <p className="font-label-caps text-xs uppercase tracking-widest text-on-surface-variant">Sélectionnez une copie et corrigez</p>
               </div>
             )}
          </div>
       </div>
    </div>
  );
};

export default App;
