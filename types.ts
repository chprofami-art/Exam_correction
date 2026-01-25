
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
  pageIndex?: number; // Index de la page où la réponse a été trouvée
}

export interface Submission {
  id: string;
  studentId: string;
  exerciseId: string; 
  imageUrls: string[]; // Supporte plusieurs pages
  rotations?: number[]; // Angle de rotation pour chaque page (0, 90, 180, 270)
  results: Record<string, GradingResult>; 
  status: 'pending' | 'graded';
}

export enum AppView {
  DASHBOARD = 'dashboard',
  EXAM_EDITOR = 'exam_editor',
  STUDENTS = 'students',
  GRADING = 'grading'
}
