import { GoogleGenAI, Type } from "@google/genai";
import { Question, QuestionType, GradingResult, Exercise } from "../types";

const ai = new GoogleGenAI({ apiKey: process.env.API_KEY });

const cleanBase64 = (base64: string) => {
  // Remove data URL prefix if present
  return base64.replace(/^data:image\/(png|jpeg|jpg|webp);base64,/, '');
};

/**
 * Parses raw text content to extract structured exam questions (Exercise).
 */
export const parseExamContent = async (
  rawText: string, 
  type: QuestionType, 
  defaultPoints: number,
  defaultPenalty: number
): Promise<Question[]> => {
  // UPGRADE: Utilisation du modèle Pro pour une meilleure compréhension de la structure
  const model = "gemini-3-pro-preview";

  const systemInstruction = `
    Tu es un expert en ingénierie pédagogique.
    Ton rôle est d'analyser un texte d'examen et de le structurer en JSON.
    
    Type d'exercice : ${type}
    Points par défaut : ${defaultPoints}
    
    RÈGLES STRICTES POUR QCM (Choix Multiples) :
    1. Chaque question a un énoncé clair.
    2. Tu DOIS extraire le tableau des 'options' (ex: ["A) Paris", "B) Londres"]).
    3. Tu DOIS identifier la bonne réponse ('correctAnswer'). Si elle est indiquée (ex: "Réponse: A", ou une astérisque *), mets la lettre ou le texte de la bonne option. Sinon laisse vide.
    
    RÈGLES POUR RÉPONSE RÉDIGÉE :
    1. Le tableau 'options' doit être vide.
    2. 'correctAnswer' contient le corrigé type si fourni.
  `;

  try {
    const response = await ai.models.generateContent({
      model: model,
      contents: { parts: [{ text: `Analyse ce texte :\n\n${rawText}` }] },
      config: {
        systemInstruction: systemInstruction,
        responseMimeType: "application/json",
        responseSchema: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              text: { type: Type.STRING, description: "L'énoncé de la question" },
              correctAnswer: { type: Type.STRING, description: "La bonne réponse ou la lettre de l'option correcte (ex: 'A')" },
              options: { 
                type: Type.ARRAY, 
                items: { type: Type.STRING },
                description: "Liste des options complètes pour QCM (ex: 'A) Option 1')" 
              }
            },
            required: ["text", "options"]
          }
        }
      }
    });

    const parsedData = JSON.parse(response.text || "[]");

    // Map to our Question interface
    return parsedData.map((item: any, index: number) => ({
      id: crypto.randomUUID(),
      number: `${index + 1}`,
      text: item.text,
      type: type,
      maxPoints: defaultPoints,
      penalty: defaultPenalty,
      correctAnswer: item.correctAnswer || '',
      options: type === QuestionType.MULTIPLE_CHOICE ? item.options : undefined
    }));

  } catch (error) {
    console.error("Erreur parsing:", error);
    throw new Error("Impossible d'analyser le texte.");
  }
};

/**
 * Solves a single question to find the correct answer using AI.
 */
export const solveQuestion = async (question: Question): Promise<string> => {
  // UPGRADE: Utilisation du modèle Pro pour un raisonnement de haute qualité
  const model = "gemini-3-pro-preview";

  let context = `Question (${question.type}): "${question.text}"\n`;
  if (question.type === QuestionType.MULTIPLE_CHOICE && question.options) {
    context += `Options:\n${question.options.join('\n')}\n`;
    context += `Instruction: Retourne UNIQUEMENT le texte exact de l'option correcte (ou la lettre si c'est ce qui est demandé).`;
  } else {
    context += `Instruction: Donne une réponse courte et concise (Corrigé type).`;
  }

  try {
    const response = await ai.models.generateContent({
      model: model,
      contents: { parts: [{ text: context }] },
      config: {
        responseMimeType: "text/plain",
      }
    });

    return response.text?.trim() || "";
  } catch (error) {
    console.error("Erreur résolution:", error);
    return "";
  }
};

/**
 * Solves ALL questions in a batch to generate the answer key.
 */
export const solveAllQuestions = async (questions: Question[]): Promise<Record<string, string>> => {
  const model = "gemini-3-pro-preview";

  if (questions.length === 0) return {};

  const simplifiedQuestions = questions.map(q => ({
    id: q.id,
    text: q.text,
    options: q.options,
    type: q.type
  }));

  const prompt = `
    Tu es un expert. Voici une liste de questions d'examen.
    Pour CHAQUE question, détermine la bonne réponse (Corrigé type).

    INSTRUCTIONS :
    1. Analyse chaque question.
    2. Pour un QCM, trouve la bonne option et renvoie son texte exact.
    3. Pour une question ouverte, rédige une réponse type concise.
    4. Renvoie une liste d'objets avec l'ID de la question et la réponse trouvée.

    QUESTIONS :
    ${JSON.stringify(simplifiedQuestions, null, 2)}
  `;

  try {
    const response = await ai.models.generateContent({
      model: model,
      contents: { parts: [{ text: prompt }] },
      config: {
        responseMimeType: "application/json",
        responseSchema: {
           type: Type.ARRAY,
           items: {
             type: Type.OBJECT,
             properties: {
               id: { type: Type.STRING },
               answer: { type: Type.STRING }
             },
             required: ["id", "answer"]
           }
        }
      }
    });

    const parsedData = JSON.parse(response.text || "[]");
    
    // Convert array to map: { id: answer }
    const answerMap: Record<string, string> = {};
    parsedData.forEach((item: any) => {
        if(item.id && item.answer) {
            answerMap[item.id] = item.answer;
        }
    });
    
    return answerMap;

  } catch (error) {
    console.error("Erreur résolution globale:", error);
    return {};
  }
};

/**
 * Grades a full exercise based on a single submission file (image).
 */
export const gradeExercise = async (
  exercise: Exercise,
  imageBase64: string
): Promise<Record<string, GradingResult>> => {
  
  // UPGRADE: Utilisation du modèle Pro pour une meilleure vision et correction
  const model = "gemini-3-pro-preview";

  // Build the exam key context
  let examContext = `EXAMEN : ${exercise.title}\n\n`;
  exercise.questions.forEach(q => {
    examContext += `ID: ${q.id}\n`;
    examContext += `Question ${q.number}: ${q.text}\n`;
    if (q.options) examContext += `Options: ${q.options.join(' | ')}\n`;
    examContext += `Réponse Attendue: ${q.correctAnswer}\n`;
    examContext += `Points Max: ${q.maxPoints} (Malus: ${q.penalty || 0})\n`;
    examContext += `---\n`;
  });

  const prompt = `
    Tu es un professeur correcteur expert.
    
    TACHE :
    Tu vas recevoir l'image d'une copie d'étudiant.
    Tu dois identifier les réponses de l'étudiant et les corriger par rapport au contexte de l'examen fourni.
    
    CONTEXTE EXAMEN :
    ${examContext}
    
    INSTRUCTIONS :
    1. Pour CHAQUE question de l'examen (identifiée par son ID), évalue la réponse de l'étudiant présente sur l'image.
    2. Attribue un score (0 à Points Max).
    3. Donne un feedback constructif.
    4. Transcris ce que tu as lu sur la copie.
    5. Si aucune réponse n'est trouvée pour une question, mets score 0 et feedback "Non répondu".
  `;

  try {
    // We use a robust ARRAY schema because dynamic Map keys are unstable with strict schemas
    const response = await ai.models.generateContent({
        model: model,
        contents: {
          parts: [
            { text: prompt },
            {
              inlineData: {
                mimeType: "image/jpeg",
                data: cleanBase64(imageBase64)
              }
            }
          ]
        },
        config: {
            responseMimeType: "application/json",
            responseSchema: {
                type: Type.ARRAY,
                items: {
                    type: Type.OBJECT,
                    properties: {
                        questionId: { type: Type.STRING, description: "L'ID exact fourni dans le contexte de l'examen" },
                        score: { type: Type.NUMBER },
                        feedback: { type: Type.STRING },
                        transcription: { type: Type.STRING, description: "Le texte lu sur la copie pour cette question" }
                    },
                    required: ["questionId", "score", "feedback", "transcription"]
                }
            }
        }
    });

    const parsedArray = JSON.parse(response.text || "[]");
    
    // Convert Array to Map for easier lookup in UI
    const resultsMap: Record<string, GradingResult> = {};
    
    parsedArray.forEach((item: any) => {
        // Ensure we match valid question IDs from our exercise
        if (item.questionId && exercise.questions.some(q => q.id === item.questionId)) {
            resultsMap[item.questionId] = {
                score: Number(item.score),
                feedback: item.feedback || "",
                transcription: item.transcription || ""
            };
        }
    });

    return resultsMap;

  } catch (error) {
    console.error("Erreur correction globale:", error);
    throw error;
  }
};