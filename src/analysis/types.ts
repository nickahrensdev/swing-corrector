// Shared types for swing capture and analysis.

/** MediaPipe pose landmark indices we use (33-point BlazePose topology). */
export const LM = {
  nose: 0,
  leftShoulder: 11,
  rightShoulder: 12,
  leftElbow: 13,
  rightElbow: 14,
  leftWrist: 15,
  rightWrist: 16,
  leftHip: 23,
  rightHip: 24,
  leftKnee: 25,
  rightKnee: 26,
  leftAnkle: 27,
  rightAnkle: 28,
  leftHeel: 29,
  rightHeel: 30,
  leftFootIndex: 31,
  rightFootIndex: 32,
} as const;

/** Bones drawn for the stick figure. */
export const SKELETON_EDGES: [number, number][] = [
  [11, 12],
  [11, 13],
  [13, 15],
  [12, 14],
  [14, 16],
  [11, 23],
  [12, 24],
  [23, 24],
  [23, 25],
  [25, 27],
  [24, 26],
  [26, 28],
  [27, 29],
  [29, 31],
  [27, 31],
  [28, 30],
  [30, 32],
  [28, 32],
];

/** Joints drawn as dots on the overlay. */
export const SKELETON_POINTS = [0, 11, 12, 13, 14, 15, 16, 23, 24, 25, 26, 27, 28, 31, 32];

/** One landmark in normalized image coordinates (0..1) plus a visibility score. */
export type Point = { x: number; y: number; v: number };

/** Pose for one video frame. `lm` is null when no person was found. */
export type PoseFrame = { t: number; lm: Point[] | null };

export type CameraView = 'face-on' | 'down-the-line';
export type Handedness = 'right' | 'left';
export type ClubId = 'driver' | '3w' | 'hybrid' | '5i' | '7i' | '9i' | 'pw' | 'sw';

export type SwingSetup = {
  club: ClubId;
  view: CameraView;
  handedness: Handedness;
  /** Golfer height in meters, used to turn pixels into real-world distances. */
  heightM: number;
};

export type PhaseName = 'address' | 'takeaway' | 'top' | 'impact' | 'finish';
export type Phases = Record<PhaseName, number>;

/**
 * How a number was obtained:
 * - measured: read directly from the pose or pixels in the video
 * - estimated: derived from measurements with a physical model or typical values
 */
export type Confidence = 'measured' | 'estimated' | 'projected';

export type Metric = {
  key: string;
  label: string;
  value: number | null;
  unit: string;
  confidence: Confidence;
  /** Optional reference range for a good swing, used to color the card. */
  target?: [number, number];
  help: string;
};

export type BallDetection = {
  /** Ball position at address, normalized. */
  address: { x: number; y: number; r: number } | null;
  /** Time the ball left its spot, if seen. */
  launchT: number | null;
  /** Ball positions seen in flight right after impact. */
  flight: { t: number; x: number; y: number }[];
};

export type TracerPoint = { x: number; y: number };

export type FlightModel = {
  ballSpeedMph: number;
  launchDeg: number;
  /** Horizontal start direction, degrees right (+) or left (-) of target. */
  startDirDeg: number;
  spinRpm: number;
  carryYd: number;
  totalYd: number;
  apexYd: number;
  /** Side view samples in yards: x = downrange, y = height. */
  side: { x: number; y: number }[];
  /** Top view samples in yards: x = downrange, y = lateral (+ right). */
  top: { x: number; y: number }[];
  /** 3D path in meters: x lateral (+ right of target line), y up, z downrange. */
  path3d: { x: number; y: number; z: number; t: number }[];
};

export type Fault = { title: string; detail: string; severity: 'info' | 'warn' };

export type SwingAnalysis = {
  version: 1;
  fps: number;
  width: number;
  height: number;
  frames: PoseFrame[];
  phases: Phases;
  swingMetrics: Metric[];
  ballMetrics: Metric[];
  ball: BallDetection;
  /**
   * False when no ball was found at address or it never left its spot (a practice swing).
   * The shot is then projected from the swing alone: carry and a straight tracer, labeled as a projection.
   * Missing on older saved analyses (treat as true).
   */
  ballDetected?: boolean;
  flight: FlightModel;
  /** Tracer polyline in normalized video coordinates, with the time each point appears. */
  tracer: (TracerPoint & { t: number })[];
  /** Hand path in normalized coordinates over the swing. */
  handPath: (TracerPoint & { t: number })[];
  faults: Fault[];
  /** Pixels per meter at the golfer, derived from their height. */
  pxPerM: number;
  /** Why club tracking was skipped, if it was. */
  clubSkipped?: 'too-small' | 'not-found';
  /** Club shaft tracking, when it was tried. */
  club?: {
    /** Share of frames where the shaft was seen. */
    coverage: number;
    /** Hands to club head, video pixels. */
    lengthPx: number;
    /** Shaft direction from the hands (radians, image coordinates) per frame, null where not seen. */
    frames: { t: number; angle: number | null }[];
    /** Club head positions (normalized) where the shaft was seen. */
    head: { t: number; x: number; y: number }[];
    /** Frame rate the shaft was sampled at around impact. */
    fps: number;
  };
};

export type SwingRecord = {
  id: string;
  createdAt: number;
  title: string;
  setup: SwingSetup;
  /** Start and end of this swing inside the source video, seconds. */
  clip: { start: number; end: number };
  /** Key used to load the source video from storage. */
  videoKey: string;
  status: 'pending' | 'analyzed' | 'failed';
  error?: string;
  /** Set when the swing came from a recorded practice session. */
  sessionId?: string;
  /** When the session started (ms), used to group swings on the home screen. */
  sessionStartedAt?: number;
  /** Short summary shown in the list. */
  summary?: { tempo: number | null; clubSpeedMph: number | null; carryYd: number | null; noBall?: boolean };
};
