
import { GoogleGenAI, Type } from "@google/genai";
import { Question, QuestionType, GradingResult, Exercise } from "../types";

// Basic Text Tasks: gemini-3-flash-preview
const FLASH_MODEL = "gemini-3-flash-preview";
// Complex Reasoning Tasks: gemini-3.1-pro-preview
const PRO_MODEL = "gemini-3.1-pro-preview";

// État de session : bascule en mode gratuit si le quota Pro est épuisé
let isFreeModelFallbackActive = false;
let fallbackLevel = 0;
let fallbackTimestamp: number | null = null;

export const setFreeModelFallback = (active: boolean) => {
  isFreeModelFallbackActive = active;
  if (active) {
    if (fallbackLevel === 0) fallbackLevel = 1;
    fallbackTimestamp = Date.now();
    window.dispatchEvent(new CustomEvent('gemini_fallback_active'));
  } else {
    fallbackLevel = 0;
    fallbackTimestamp = null;
    window.dispatchEvent(new CustomEvent('gemini_fallback_reset'));
  }
};

export const getIsFreeModelActive = () => isFreeModelFallbackActive;
export const getFallbackTimestamp = () => fallbackTimestamp;

export const resetModelFallback = () => {
  setFreeModelFallback(false);
};

// Next midnight Pacific Time
export const getNextMidnightPT = () => {
  // PT is UTC-8 (or UTC-7 with DST). We can just use a simplistic approach: 
  // Get current time in PT, set to midnight, add 1 day.
  // Alternatively, just return a formatted string for the user indicating midnight PT.
  const d = new Date();
  const options: Intl.DateTimeFormatOptions = { 
    timeZone: 'America/Los_Angeles', 
    year: 'numeric', month: '2-digit', day: '2-digit', 
    hour: '2-digit', minute: '2-digit', second: '2-digit' 
  };
  // To get the next midnight, we can just say "Minuit Heure du Pacifique (PT)"
  // Let's compute actual next midnight in user's local timezone
  const ptDate = new Date(d.toLocaleString("en-US", {timeZone: "America/Los_Angeles"}));
  const nextMidnightPT = new Date(ptDate);
  nextMidnightPT.setDate(ptDate.getDate() + 1);
  nextMidnightPT.setHours(0, 0, 0, 0);
  
  // Diff in hours
  const diffHours = (nextMidnightPT.getTime() - ptDate.getTime()) / (1000 * 60 * 60);
  
  const localRestoreTime = new Date(d.getTime() + diffHours * 60 * 60 * 1000);
  
  return localRestoreTime;
};

// --- Utilitaires ---

const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

/**
 * Enregistre un appel API réussi dans le localStorage pour le suivi du quota 24h
 */
const recordApiCall = () => {
  try {
    const log: number[] = JSON.parse(localStorage.getItem('api_usage_log') || '[]');
    log.push(Date.now());
    const limit = Date.now() - (24 * 60 * 60 * 1000);
    const filteredLog = log.filter(ts => ts > limit);
    localStorage.setItem('api_usage_log', JSON.stringify(filteredLog));
    window.dispatchEvent(new Event('api_call_recorded'));
  } catch (e) {
    console.error("Erreur log API:", e);
  }
};

/**
 * Wrapper pour exécuter des appels API avec une logique de réessai automatique
 * et bascule automatique vers le modèle gratuit en cas de quota épuisé.
 */
async function callWithRetry<T>(
  operationName: string,
  apiCall: () => Promise<T>,
  retries = 4, // Allow more retries spacing out for 429
  baseDelay = 3000
): Promise<T> {
  for (let i = 0; i <= retries; i++) {
    try {
      const result = await apiCall();
      recordApiCall();
      return result;
    } catch (error: any) {
      const msg = (error instanceof Error ? error.message : JSON.stringify(error)).toLowerCase();
      const stringifiedError = JSON.stringify(error).toLowerCase();
      const isQuota = msg.includes('quota') || msg.includes('429') || msg.includes('exhausted') || msg.includes('limit') || msg.includes('503') || msg.includes('overloaded') || stringifiedError.includes('429') || stringifiedError.includes('503');
      
      if (isQuota) {
        if (fallbackLevel === 0) {
          console.warn(`[${operationName}] Quota détecté. Bascule vers gemini-2.5-flash.`);
          fallbackLevel = 1; /* directly to flash */
          setFreeModelFallback(true);
          i = -1;
          continue;
        }
      }

      if (i === retries) {
         console.error(`[${operationName}] API call failed completely:`, error);
         if (isQuota) {
           const restoreTime = getNextMidnightPT();
           const timeStr = restoreTime.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
           const dateStr = restoreTime.toLocaleDateString();
           throw new Error(`Quota API toujours dépassé (y compris sur le modèle de repli) après plusieurs tentatives. Le quota sera réinitialisé vers : ${dateStr} à ${timeStr} (heure locale).`);
         }
         throw error;
      }

      const delayTime = baseDelay * Math.pow(2, i);
      await wait(delayTime);
    }
  }
  throw new Error("Echec de l'appel IA.");
}

const FALLBACK_2_5_FLASH_MODEL = "gemini-2.5-flash"; // final safety net

const getModelToUse = (preferredModel: string) => {
  if (fallbackLevel === 1) return FALLBACK_2_5_FLASH_MODEL;
  return preferredModel;
};

/**
 * Extrait les données pures et le type mime d'une chaîne base64
 */
const parseBase64Image = (base64: string) => {
  const matches = base64.match(/^data:(image\/(?:png|jpeg|jpg|webp));base64,(.+)$/);
  if (!matches) {
    const cleanData = base64.replace(/^data:image\/(png|jpeg|jpg|webp);base64,/, '');
    return { mimeType: "image/jpeg", data: cleanData };
  }
  return { mimeType: matches[1], data: matches[2] };
};

// --- LOGIQUE API GEMINI ---

export const refineCorrectAnswer = async (text: string): Promise<string> => {
  if (!text.trim()) return "";
  
  return callWithRetry("Refine Answer", async () => {
    const ai = new GoogleGenAI({ apiKey: process.env.API_KEY });
    const prompt = `
      Tu es un expert pédagogique. Voici un brouillon de corrigé type fourni par un enseignant :
      "${text}"
      TACHE : Nettoie le texte, garde l'essentiel, sois concis. Retourne UNIQUEMENT le texte corrigé.
    `;

    const response = await ai.models.generateContent({
      model: getModelToUse(PRO_MODEL),
      contents: { parts: [{ text: prompt }] },
    });
    return response.text?.trim() || text;
  });
};

export const parseExamContent = async (
  rawText: string, 
  type: QuestionType, 
  defaultPoints: number,
  defaultPenalty: number
): Promise<Question[]> => {
  
  return callWithRetry("Parse Exam", async () => {
    const ai = new GoogleGenAI({ apiKey: process.env.API_KEY });
    const systemInstruction = `Analyse et structure en JSON cet examen. Type: ${type}, Points: ${defaultPoints}.`;

    const response = await ai.models.generateContent({
      model: getModelToUse(PRO_MODEL),
      contents: { parts: [{ text: rawText }] },
      config: {
        systemInstruction: systemInstruction,
        responseMimeType: "application/json",
        responseSchema: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              text: { type: Type.STRING },
              correctAnswer: { type: Type.STRING },
              options: { type: Type.ARRAY, items: { type: Type.STRING } }
            },
            required: ["text", "options"]
          }
        }
      }
    });

    const parsedData = JSON.parse(response.text || "[]");
    return parsedData.map((item: any, index: number) => ({
      id: crypto.randomUUID(),
      number: `${index + 1}`,
      text: item.text,
      type: type,
      maxPoints: defaultPoints,
      penalty: defaultPenalty,
      correctAnswer: item.correctAnswer || '',
      options: type === QuestionType.MULTIPLE_CHOICE ? (item.options || []) : undefined
    }));
  }); 
};

export const parseFullExamDocument = async (
  inlineData: { mimeType: string; data: string } | null,
  rawText: string | null
) => {
  return callWithRetry("Parse Full Exam", async () => {
    const ai = new GoogleGenAI({ apiKey: process.env.API_KEY });
    const systemInstruction = `Analyse et structure en JSON cet examen. Identifie s'il y a plusieurs exercices. Extrais chaque exercice avec son titre, ses critères généraux de correction (s'ils existent), et ses questions.
Pour chaque question, détermine si c'est un "QCM" (Multiple Choice) ou une question "TEXT" (Ouverte).
Déduis également le pointage (maxPoints) si présent ou utilise 1 par défaut.
Déduis les critères de correction spécifiques si présents, ou le corrigé.
Conserve la numérotation originale des questions.`;

    const parts: any[] = [];
    if (inlineData) {
      parts.push({ inlineData });
    }
    if (rawText) {
      parts.push({ text: rawText });
    }

    const response = await ai.models.generateContent({
      model: getModelToUse(PRO_MODEL), // the complex layout extraction needs the Pro model usually
      contents: { parts },
      config: {
        systemInstruction: systemInstruction,
        responseMimeType: "application/json",
        responseSchema: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              title: { type: Type.STRING },
              generalCriteria: { type: Type.STRING },
              questions: {
                type: Type.ARRAY,
                items: {
                    type: Type.OBJECT,
                    properties: {
                        number: { type: Type.STRING },
                        text: { type: Type.STRING },
                        type: { type: Type.STRING, enum: ["QCM", "TEXT"] },
                        maxPoints: { type: Type.NUMBER },
                        options: { type: Type.ARRAY, items: { type: Type.STRING } },
                        correctAnswer: { type: Type.STRING },
                        criteria: { 
                            type: Type.ARRAY, 
                            items: { 
                                type: Type.OBJECT, 
                                properties: { text: { type: Type.STRING }, points: { type: Type.NUMBER } } 
                            } 
                        }
                    },
                    required: ["number", "text", "type", "maxPoints"]
                }
              }
            },
            required: ["title", "questions"]
          }
        }
      }
    });

    const parsedData = JSON.parse(response.text || "[]");
    return parsedData;
  });
};

export const extractSolutionsFromDocument = async (
  inlineData: { mimeType: string; data: string } | null,
  rawText: string | null,
  currentQuestions: Question[]
) => {
  return callWithRetry("Extract Solutions", async () => {
    const ai = new GoogleGenAI({ apiKey: process.env.API_KEY });
    const systemInstruction = `Voici un document de corrigé. Tu dois extraire les critères généraux de l'exercice (s'il y en a) et associer les réponses et les critères de correction contenus dans ce fichier aux questions existantes fournies au format JSON.
Pour chaque question existante (identifiée par son id), renvoie la réponse correcte (correctAnswer) et extrais les critères de correction (criteria) si disponibles dans le corrigé pour cette question spécifique (même s'il s'agit d'un QCM). S'il y a des points associés aux critères, récupère-les, sinon mets par défaut.`;

    const parts: any[] = [];
    if (inlineData) {
      parts.push({ inlineData });
    }
    if (rawText) {
      parts.push({ text: rawText });
    }
    parts.push({ 
      text: "Questions existantes:\n" + JSON.stringify(currentQuestions.map(q => ({ id: q.id, number: q.number, text: q.text, type: q.type })))
    });

    const response = await ai.models.generateContent({
      model: getModelToUse(PRO_MODEL),
      contents: { parts },
      config: {
        systemInstruction: systemInstruction,
        responseMimeType: "application/json",
        responseSchema: {
          type: Type.OBJECT,
          properties: {
             generalCriteria: { type: Type.STRING },
             questionsSolutions: {
               type: Type.ARRAY,
               items: {
                 type: Type.OBJECT,
                 properties: {
                   id: { type: Type.STRING },
                   correctAnswer: { type: Type.STRING },
                   criteria: { 
                       type: Type.ARRAY, 
                       items: { 
                           type: Type.OBJECT, 
                           properties: { text: { type: Type.STRING }, points: { type: Type.NUMBER } } 
                       } 
                   }
                 },
                 required: ["id", "correctAnswer"]
               }
             }
          },
          required: ["questionsSolutions"]
        }
      }
    });

    const parsedData = JSON.parse(response.text || "{}");
    return parsedData;
  });
};

export const solveQuestion = async (question: Question): Promise<string> => {
  return callWithRetry("Solve Question", async () => {
    const ai = new GoogleGenAI({ apiKey: process.env.API_KEY });
    let context = `Résous cette question. Type: ${question.type}. Enoncé: "${question.text}"`;

    const response = await ai.models.generateContent({
      model: getModelToUse(PRO_MODEL),
      contents: { parts: [{ text: context }] },
    });
    return response.text?.trim() || "";
  });
};

export const gradeExercise = async (
  exercise: Exercise,
  imagesBase64: string[]
): Promise<Record<string, GradingResult>> => {
  if (imagesBase64.length === 0) throw new Error("Aucune image à corriger.");

  return callWithRetry("Grade Exercise", async () => {
    const ai = new GoogleGenAI({ apiKey: process.env.API_KEY });
    let examContext = `Correction de : "${exercise.title}"\n`;
    if (exercise.generalCriteria) {
      examContext += `CRITÈRES GÉNÉRAUX DE L'EXERCICE (à appliquer globalement) : ${exercise.generalCriteria}\n\n`;
    }
    exercise.questions.forEach(q => {
      let critStr = "";
      if (q.criteria && q.criteria.length > 0) {
        critStr = " Critères: " + q.criteria.map(c => `[${c.text}: ${c.points} pts]`).join(", ") + ".";
      }
      examContext += `ID:${q.id} Q:${q.text} Corr: ${q.correctAnswer} Max:${q.maxPoints}${critStr}\n`;
    });

    const imageParts = imagesBase64.map(base64 => {
      const { mimeType, data } = parseBase64Image(base64);
      return { inlineData: { mimeType, data } };
    });

    const promptText = `Analyse la copie. Transcris la réponse, calcule le score en fonction du corrigé et des critères fournis (s'ils existent), donne un feedback court, pageIndex. JSON format. \n ${examContext}`;

    const response = await ai.models.generateContent({
        model: getModelToUse(PRO_MODEL),
        contents: { parts: [ { text: promptText }, ...imageParts ] },
        config: {
            responseMimeType: "application/json",
            responseSchema: {
                type: Type.ARRAY,
                items: {
                    type: Type.OBJECT,
                    properties: {
                        questionId: { type: Type.STRING },
                        score: { type: Type.NUMBER },
                        feedback: { type: Type.STRING },
                        transcription: { type: Type.STRING },
                        pageIndex: { type: Type.NUMBER }
                    },
                    required: ["questionId", "score", "feedback", "transcription", "pageIndex"]
                }
            }
        }
    });

    const parsedArray = JSON.parse(response.text || "[]");
    const resultsMap: Record<string, GradingResult> = {};
    parsedArray.forEach((item: any) => {
        if (item.questionId) {
            resultsMap[item.questionId] = { 
                score: Number(item.score) || 0, 
                feedback: item.feedback || "...", 
                transcription: item.transcription || "",
                pageIndex: item.pageIndex || 0
            };
        }
    });
    exercise.questions.forEach(q => {
      if (!resultsMap[q.id]) resultsMap[q.id] = { score: 0, feedback: "Non trouvé.", transcription: "", pageIndex: 0 };
    });
    return resultsMap;
  });
};
