export type AqiCategory =
  | "Good"
  | "Satisfactory"
  | "Moderate"
  | "Poor"
  | "Very Poor"
  | "Severe"
  | "No data";

export interface City {
  city_id: string;
  name: string;
  state: string | null;
  latitude: number;
  longitude: number;
  data_quality_score: number | null;
  status: string;
  areas: number;
  current_aqi: number | null;
  latest_at: string | null;
}

export interface Area {
  area_id: number;
  name: string;
  latitude: number;
  longitude: number;
  aqi: number | null;
  pm25: number | null;
  pm10: number | null;
  timestamp: string | null;
  is_estimated: boolean;
  road_density: number | null;
  green_cover_pct: number | null;
  industrial_distance_km: number | null;
}

export interface ForecastPoint {
  forecast_id: number;
  target_time: string;
  horizon_hours: number;
  predicted_aqi: number;
  lower_bound: number;
  upper_bound: number;
  predicted_pm25: number | null;
  category: AqiCategory;
  model_version: string | null;
}

export interface Explanation {
  rank: number;
  driver_name: string;
  plain_english_reason: string;
  impact_value: number;
}

export interface ForecastBundle {
  area: Area;
  issuedAt: string | null;
  /** True when the newest observations are old and were shifted forward. */
  stale?: boolean;
  /** Timestamp of the observation the forecast is anchored on. */
  observedAt?: string | null;
  points: ForecastPoint[];
  explanations: Record<string, Explanation[]>;
}

export interface AdviceProfile {
  profile_id: string;
  name: string;
  description: string;
  icon: string | null;
  advice_text: Record<string, { do: string[]; dont: string[] }>;
  sort_order: number;
}

export interface CoverageRow {
  city_id: string;
  name: string;
  areas: number;
  readings: number;
  aqi_readings: number;
  first_ts: string | null;
  last_ts: string | null;
  completeness: number | null;
  data_quality_score: number | null;
  status: string;
  source: string;
}
