
export enum QuestionType {
  SHORT_ANSWER = 'Réponse courte',
  MULTIPLE_CHOICE = 'QCM',
  TEXT = 'Question Ouverte'
}

export interface Question {
  id: string;
  number: string;
  text: string;
  type: QuestionType;
  maxPoints: number;
  penalty?: number; 
  correctAnswer: string; 
  options?: string[]; 
}

export interface Exercise {
  id: string;
  title: string;
  createdAt: Date;
  questions: Question[];
}

export interface Student {
  id: string;
  name: string;
}

export interface GradingResult {
  score: number;
  feedback: string;
  transcription: string;
}

export interface Submission {
  id: string;
  studentId: string;
  exerciseId: string; // Linked to Exercise, not individual question
  imageUrl?: string; // One image for the whole exercise
  results: Record<string, GradingResult>; // Map questionId -> GradingResult
  status: 'pending' | 'graded';
}

export enum AppView {
  DASHBOARD = 'dashboard',
  EXAM_EDITOR = 'exam_editor',
  STUDENTS = 'students',
  GRADING = 'grading'
}
