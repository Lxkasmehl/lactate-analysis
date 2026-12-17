// Shape of the analysis summary produced by the engine (lactate_analysis.report_data.build_summary).
export interface Interval { median: number; lo95: number; hi95: number; lo80?: number; hi80?: number }
export interface Change extends Interval { label: string; week_start: string; prob_faster: number; verdict: string }
export interface Week extends Interval { week_start: string; has_data: boolean; lo80: number; hi80: number }
export interface Segment { from_rep: number | null; to_rep: number; pace: number | null; measured_pace: number; lactate: number }
export interface SessionSummary {
  session_id: string; date: string; period: string | null; workout_type: string | null; label?: string | null; surface: string | null;
  surface_group: string; segments: Segment[]; mean_pace_all_reps: number | null; pacing_change_s: number | null;
  mean_pace_s_per_km: number; mean_lactate: number; normalized_pace: Record<string, number>; form_s_per_km: number;
  n_reps: number; temperature_c: number | null;
}
export interface Factor {
  key: string; label: string; unit: string; rationale: string; prior_mean: number; prior_sd: number;
  median: number; ci95: [number, number]; n_reps_affected: number; learned_from_data: boolean;
}
export interface ShoeSummary { shoe: string; n_reps: number; n_sessions: number; median: number; ci95: [number, number]; prob_most_efficient: number }
export interface Similar {
  session_id: string; date: string; period: string | null; workout_type: string | null; label?: string | null; surface_group: string;
  mean_pace_s_per_km: number; mean_lactate: number; raw_pace_diff: number; conditions_correction: number;
  curve_correction: number; normalized_diff: number;
}
export interface Planner {
  fitness_now: number[]; steepness: number[]; baseline: number[]; factor_keys: string[]; cost: number[][];
  drift_vs_level: number[]; shoe_names: string[]; shoe_effects: number[][]; reference_lactate: number;
  standard: { temperature_c: number; humidity_pct: number; rep_time_s: number; rest_fraction: number; accumulated_work_min: number };
}
export interface HeartRatePlanner {
  hr_at_2_now: number[]; bpm_per_log_lactate: number[]; rep_duration: number[]; heat: number[]; treadmill: number[]; indoor: number[];
}
export interface Summary {
  generated_at: string;
  data_summary: { n_rows_total: number; n_rows_modeled: number; n_sessions: number; date_range: [string, string] };
  headline: string;
  status: { as_of_week: string; current: Record<string, Interval>; comparisons: Change[] };
  cycles: { label: string; start_date: string; end_date: string | null; n_sessions: number;
    pace_at_reference: Interval | null; change_vs_previous: Change | null }[];
  fitness: {
    reference_lactate: number; targets: number[]; trend: Record<string, Week[]>;
    structures: { label: string; pace: Record<string, Interval> }[];
    sessions: SessionSummary[]; factors: Factor[]; shoes: ShoeSummary[]; n_reps_with_shoe: number;
    curve: { baseline_mmol: Interval; s_per_km_2_to_3: Interval; lactate_drop_5s_slower_pct: Interval };
    day_to_day_form_sd_s_per_km: number;
    within_session: {
      by_level: { lactate: number; pct_per_10min: Interval; prob_rises: number }[];
      prob_depends_on_level: number;
      held_pace: { down: number; same: number; up: number; n_whole_segments: number; n: number; tolerance_s_per_km: number };
    };
    carryover: {
      tau_min: Interval; learned_from_data: boolean; prior_tau_min: number;
      examples: { label: string; earlier_reps_pct: Interval }[];
      n_later_reps: number; n_from_sheet: number; n_from_earlier_tests: number; n_unknown: number; n_uneven: number;
      uneven_threshold_s: number;
    };
    planner: Planner;
    diagnostics: { n_reps: number; n_sessions: number; outdoor_temperature_missing_sessions: string[];
      assumed_indoor_track_sessions: string[]; n_divergences: number; max_rhat: number; converged: boolean };
  };
  similar_sessions: Record<string, Similar[]>;
  heart_rate: null | {
    planner: HeartRatePlanner; n_reps: number; structures: { label: string; hr: Record<string, Interval> }[];
    trend_at_2: Week[]; bpm_2_to_3: Interval; heat_bpm_per_c: number;
  };
  data_quality: { fill_rates: Record<string, number>; outdoor_temperature_missing_sessions: string[];
    assumed_indoor_track_sessions: string[]; max_effort_rows_excluded: number; max_effort_workout_types: string[] };
}
