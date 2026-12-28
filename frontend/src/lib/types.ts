export type AspectRatio = "16:9" | "9:16" | "1:1";

export interface Parameters {
  aspect_ratio: AspectRatio;
  duration_seconds: number;
  genre: "accion" | "drama" | "romance" | "suspenso" | "ciencia_ficcion" | "documental";
  look: "cinematografico" | "documental";
  resolution: "1080p" | "2160p";
  accent: "neutro" | "dominicano";
}

export interface Asset {
  id: string;
  message_id: string | null;
  filename: string;
  media_type: string;
  width: number;
  height: number;
  created_at: string;
}

export interface Message {
  id: string;
  role: "user" | "assistant";
  content: string;
  status: "complete" | "streaming" | "error" | "cancelled";
  error: string | null;
  created_at: string;
  assets: Asset[];
}

export interface Project {
  id: string;
  title: string;
  parameters: Parameters;
  script: string;
  script_version: number;
  /** Cuántas etapas, en orden, están aprobadas. */
  approved_stages: number;
  draft: string;
  version: number;
  created_at: string;
  updated_at: string;
}

export type StageId = "script" | "characters" | "scenes";

export interface CharacterData {
  name: string;
  role: string;
  on_screen: boolean;
  age: string;
  face: string;
  front_view: string;
  side_view: string;
  body: string;
  features: string;
  wardrobe: string;
  voice: string;
  expressions: string;
  identity: string;
}

export interface SceneData {
  title: string;
  duration_seconds: number;
  description: string;
  character_ids: string[];
  dialogue: string;
  camera: string;
  lighting: string;
  ambience: string;
  image_prompt: string;
  animation_prompt: string;
}

/** Ficha editable de una etapa, con su propia versión. */
export interface Item<Data> {
  id: string;
  version: number;
  data: Data;
}

export type Character = Item<CharacterData>;
export type Scene = Item<SceneData>;
export type ItemKind = "characters" | "scenes";

export interface ProjectDetail extends Project {
  characters: Character[];
  scenes: Scene[];
  /** Último intento de generar cada etapa. */
  jobs: Generation[];
  messages: Message[];
  assets: Asset[];
  cost_usd: number;
}

export interface ProjectSummary {
  id: string;
  title: string;
  parameters: Parameters;
  updated_at: string;
  cover_asset_id: string | null;
  message_count: number;
  cost_usd: number;
}

export interface Generation {
  id: string;
  project_id: string | null;
  project_title: string;
  kind: string;
  provider: string;
  model: string;
  status: "running" | "complete" | "error" | "cancelled";
  prompt: string;
  input_tokens: number | null;
  output_tokens: number | null;
  cost_usd: number | null;
  error: string | null;
  started_at: string;
  finished_at: string | null;
}

export interface History {
  items: Generation[];
  total: number;
  total_cost_usd: number;
  unreported: number;
}

export interface StudioStatus {
  assistant_configured: boolean;
  assistant_model: string;
  max_upload_mb: number;
}

/** Campos que el guardado automático envía al servidor. */
export type Changes = Partial<Pick<Project, "title" | "parameters" | "draft">>;
