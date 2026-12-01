// Ambient types for client/app.ts (a classic browser script, not a module).

interface Window {
  GALF_V: string;
}

interface Navigator {
  /** iOS Safari: true when launched from the home screen. */
  standalone?: boolean;
}

/** marked (loaded lazily from the CDN for the manual). */
declare const marked: { parse(md: string, opts?: unknown): string } | undefined;

/** Client preferences (GET/PUT /api/prefs). */
interface GalfPrefs {
  theme: string;
  ocr_enabled: boolean;
  sim_in_handicap: boolean;
  entry_mode: string;
  show_hole_hcp: boolean;
  home_club: string;
  preferred_tee?: string;
  ocr_llm_url?: string;
  ocr_llm_model?: string;
  ocr_llm_verified?: boolean;
  ocr_llm_api_key_set?: boolean;
  ocr_llm_ready?: boolean;
}

/** Global UI state object `S`. */
interface GalfState {
  courses: any[];
  clubs: any[];
  handicap: number | null;
  editingClub: any;
  prefs: GalfPrefs;
  // Log round
  logCourse: any;
  logTee: any;
  logHoles: string;
  logType: string;
  logSerious: boolean;
  logMode: string;
  logDate: string;
  logEditSnap: any;
  logFillIdxs: any;
  logIsSim: boolean;
  holesToScore: any[];
  currentHoleIdx: number;
  holeScores: any[];
  holeClubs: any[];
  holeSimPutts: any;
  clubOptions: any[];
  clubFullNames: Record<string, string>;
  distByAbbr: Record<string, any>;
  clubUsage: Record<string, any>;
  wedgeMatrix: any[];
  logOptionsOpen: boolean;
  // Scorecard
  viewRound: any;
  viewRoundIdx: any;
  // Course editor
  editCourse: any;
  // Set lazily by individual screens
  viewPractice?: any;
  csClub?: string | null;
  sortedClubs?: any[];
  sortedClubsNoDriver?: any[];
  viewCourseName?: string;
  viewCourseTee?: string;
}

/** fetch() options accepted by api(). */
interface ApiOpts extends RequestInit {
  headers?: Record<string, string>;
}
