
import { GoogleGenAI, Type } from "@google/genai";
import { Question, QuestionType, GradingResult, Exercise } from "../types";

// Basic Text Tasks: gemini-3-flash-preview
const FLASH_MODEL = "gemini-3-flash-preview";
// Complex Reasoning Tasks: gemini-3.1-pro-preview
const PRO_MODEL = "gemini-3.1-pro-preview";

// État de session : bascule en mode gratuit si le quota Pro est épuisé
let isFreeModelFallbackActive = false;

export const setFreeModelFallback = (active: boolean) => {
  isFreeModelFallbackActive = active;
  if (active) {
    window.dispatchEvent(new CustomEvent('gemini_fallback_active'));
  }
};

export const getIsFreeModelActive = () => isFreeModelFallbackActive;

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
  retries = 3, // Réduit pour basculer plus vite vers le gratuit si nécessaire
  baseDelay = 2000
): Promise<T> {
  for (let i = 0; i <= retries; i++) {
    try {
      const result = await apiCall();
      recordApiCall();
      return result;
    } catch (error: any) {
      const msg = error.message?.toLowerCase() || "";
      const isQuota = msg.includes('quota') || msg.includes('429') || msg.includes('exhausted') || msg.includes('limit');
      
      if (isQuota && !isFreeModelFallbackActive) {
        console.warn(`[${operationName}] Quota détecté. Activation du mode de repli gratuit.`);
        setFreeModelFallback(true);
        // On relance l'appel immédiatement car le modèle va changer via getModelToUse()
        throw error; 
      }

      if (i === retries) throw error;

      const delayTime = baseDelay * Math.pow(2, i);
      await wait(delayTime);
    }
  }
  throw new Error("Echec de l'appel IA.");
}

const getModelToUse = (preferredModel: string) => {
  return isFreeModelFallbackActive ? FLASH_MODEL : preferredModel;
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
      model: FLASH_MODEL, // Déjà gratuit/flash par nature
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
      model: FLASH_MODEL,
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
