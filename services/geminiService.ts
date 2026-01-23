
import { GoogleGenAI, Type } from "@google/genai";
import { Question, QuestionType, GradingResult, Exercise } from "../types";

// Basic Text Tasks: gemini-3-flash-preview
const FLASH_MODEL = "gemini-3-flash-preview";
// Complex Reasoning Tasks: gemini-3-pro-preview
const PRO_MODEL = "gemini-3-pro-preview";

// --- Utilitaires ---

const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

/**
 * Enregistre un appel API réussi dans le localStorage pour le suivi du quota 24h
 */
const recordApiCall = () => {
  try {
    const log: number[] = JSON.parse(localStorage.getItem('api_usage_log') || '[]');
    log.push(Date.now());
    // On ne garde que les dernières 24h pour ne pas saturer le stockage
    const limit = Date.now() - (24 * 60 * 60 * 1000);
    const filteredLog = log.filter(ts => ts > limit);
    localStorage.setItem('api_usage_log', JSON.stringify(filteredLog));
    // Déclenche un événement personnalisé pour mettre à jour l'UI
    window.dispatchEvent(new Event('api_call_recorded'));
  } catch (e) {
    console.error("Erreur log API:", e);
  }
};

/**
 * Wrapper pour exécuter des appels API avec une logique de réessai automatique
 * en cas d'erreur de quota (429 / Resource Exhausted).
 */
async function callWithRetry<T>(
  operationName: string,
  apiCall: () => Promise<T>,
  retries = 6,
  baseDelay = 3000
): Promise<T> {
  for (let i = 0; i <= retries; i++) {
    try {
      const result = await apiCall();
      recordApiCall(); // Enregistre le succès
      return result;
    } catch (error: any) {
      const msg = error.message?.toLowerCase() || "";
      const isQuota = msg.includes('quota') || msg.includes('429') || msg.includes('exhausted') || msg.includes('limit');
      
      if (!isQuota || i === retries) {
        if (isQuota) {
           throw new Error(`⚠️ QUOTA ATTEINT (${operationName})\n\n1. Si vous testez vite : C'est la limite par minute. Attendez 1 à 2 minutes.\n2. Si vous avez beaucoup travaillé : C'est la limite journalière. Elle revient à 9h00 du matin (heure FR).`);
        }
        throw error;
      }

      const delayTime = baseDelay * Math.pow(2, i);
      console.warn(`[${operationName}] Pause Quota (${delayTime/1000}s) avant nouvel essai... (${i + 1}/${retries})`);
      await wait(delayTime);
    }
  }
  throw new Error("Echec de l'appel IA.");
}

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
      
      TACHE :
      1. Nettoie le texte (orthographe, clarté).
      2. Garde le contenu essentiel pour une correction automatique.
      3. Sois concis et professionnel.
      4. Retourne UNIQUEMENT le texte corrigé.
    `;

    // Proofreading task: use flash
    const response = await ai.models.generateContent({
      model: FLASH_MODEL,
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
    const systemInstruction = `
      Tu es un expert en ingénierie pédagogique.
      Ton rôle est d'analyser un texte d'examen et de le structurer en JSON.
      
      Type d'exercice : ${type}
      Points par défaut : ${defaultPoints}
      
      IMPORTANT :
      - Extrais chaque question séparément.
      - Si QCM : extrais les options et identifie la bonne réponse.
      - Si TEXTE : laisse les options vides et génère un corrigé type cohérent si possible.
    `;

    // Structuring task: use flash
    const response = await ai.models.generateContent({
      model: FLASH_MODEL,
      contents: { parts: [{ text: `Analyse ce texte d'examen :\n\n${rawText}` }] },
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
              options: { 
                type: Type.ARRAY, 
                items: { type: Type.STRING }
              }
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
  }, 6, 3000); 
};

export const solveQuestion = async (question: Question): Promise<string> => {
  return callWithRetry("Solve Question", async () => {
    const ai = new GoogleGenAI({ apiKey: process.env.API_KEY });
    let context = `Tu es un expert. Résous cette question d'examen.\nType: ${question.type}\nEnoncé: "${question.text}"\n`;
    if (question.type === QuestionType.MULTIPLE_CHOICE && question.options) {
      context += `Options possibles :\n${question.options.map(o => "- " + o).join('\n')}\n`;
      context += `Consigne : Répond par le texte exact de l'option correcte uniquement.`;
    } else {
      context += `Consigne : Rédige un corrigé type court et précis.`;
    }

    // Advanced reasoning task: use pro
    const response = await ai.models.generateContent({
      model: PRO_MODEL,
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

    let examContext = `CONTEXTE DE L'EXAMEN : "${exercise.title}"\n\nQUESTIONS ET CORRIGÉS :\n`;
    exercise.questions.forEach(q => {
      examContext += `ID_QUESTION: ${q.id}\n- Question ${q.number}: ${q.text}\n- Réponse attendue: ${q.correctAnswer}\n- Points maximum: ${q.maxPoints}\n\n`;
    });

    const imageParts = imagesBase64.map(base64 => {
      const { mimeType, data } = parseBase64Image(base64);
      return {
        inlineData: { mimeType, data }
      };
    });

    const promptText = `
      Tu es un professeur correcteur. Analyse la copie d'élève fournie en images (peut être sur plusieurs pages).
      Compare les réponses de l'élève avec le CONTEXTE DE L'EXAMEN fourni.
      
      Pour chaque question identifiée :
      1. Transcris fidèlement ce que l'élève a écrit ('transcription').
      2. Attribue un score ('score') entre 0 et le maximum autorisé.
      3. Donne un feedback constructif et court ('feedback').
      
      ${examContext}
    `;

    // Complex multimodal and reasoning task: use pro
    const response = await ai.models.generateContent({
        model: PRO_MODEL,
        contents: { 
          parts: [ 
            { text: promptText }, 
            ...imageParts 
          ] 
        },
        config: {
            responseMimeType: "application/json",
            responseSchema: {
                type: Type.ARRAY,
                items: {
                    type: Type.OBJECT,
                    properties: {
                        questionId: { type: Type.STRING, description: "L'ID_QUESTION exact fourni dans le contexte" },
                        score: { type: Type.NUMBER },
                        feedback: { type: Type.STRING },
                        transcription: { type: Type.STRING }
                    },
                    required: ["questionId", "score", "feedback", "transcription"]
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
                feedback: item.feedback || "Aucun commentaire.", 
                transcription: item.transcription || "Non déchiffré." 
            };
        }
    });

    exercise.questions.forEach(q => {
      if (!resultsMap[q.id]) {
        resultsMap[q.id] = { score: 0, feedback: "Réponse non trouvée sur la copie.", transcription: "" };
      }
    });

    return resultsMap;
  }, 6, 5000);
};
