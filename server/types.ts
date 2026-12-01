import type { PyFloat, PyNum } from "./pycompat.js";

/* eslint-disable @typescript-eslint/no-explicit-any */
/** A parsed client JSON object (Python dict from request.get_json()). */
export type JsonObj = Record<string, any>;

/** _round_to_dict(): every key always present. */
export interface RoundDict {
  id: number;
  course_name: string | null;
  tee_color: string | null;
  date: string | null;
  total_score: number | null;
  par: number | null;
  tee_rating: PyFloat | null;
  tee_slope: number | null;
  target_score: number | null;
  holes_played: number | null;
  holes_choice: string | null;
  round_type: string | null;
  is_serious: boolean | null;
  is_sim: boolean | null;
  notes: string | null;
  scores: any[];
  detailed_stats: any[];
  pars: number[] | null;
  hole_hcp: number[] | null;
  course_handicap: number | null;
}

/** Anything the WHS helpers read: a real round or a paired virtual 18. */
export interface RoundLike {
  total_score?: number | null;
  tee_rating?: PyNum | null;
  tee_slope?: number | null;
  holes_played?: number | null;
  holes_choice?: string | null;
  scores?: any[] | null;
  pars?: number[] | null;
  hole_hcp?: number[] | null;
}

/** _pair_nine_holes() virtual 18-hole entry. */
export interface PairedRound {
  course_name: string | null;
  tee_color: string | null;
  total_score: number;
  tee_rating: PyFloat;
  tee_slope: number | null;
  holes_played: 18;
  date: string;
  _paired: true;
  _front: RoundDict;
  _back: RoundDict;
}

export type Entry18 = RoundDict | PairedRound;

export interface TeeBoxDict {
  color: string;
  rating: PyFloat | null;
  slope: number | null;
  handicap: PyFloat | null;
}

/** _course_to_dict() (+ last_played / rounds_count from get_courses). */
export interface CourseDict {
  name: string;
  club: string;
  pars: number[];
  hole_hcp: number[] | null;
  tee_boxes: TeeBoxDict[];
  yardages: Record<string, any[]>;
  last_played?: string | null;
  rounds_count?: number;
}

export interface ClubDict {
  name: string;
  distance: number | null;
  notes: string;
  in_bag: boolean;
  partials?: Record<string, any>;
}

export interface TrainingDict {
  id: number;
  date: string | null;
  drills: any[];
  notes: string;
  duration_minutes: number | null;
}
