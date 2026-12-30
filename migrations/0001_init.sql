CREATE TABLE IF NOT EXISTS article_delta (
  id TEXT PRIMARY KEY,
  text_id TEXT,
  num TEXT,
  etat TEXT,
  date_debut TEXT,
  payload TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS meta (
  k TEXT PRIMARY KEY,
  v TEXT NOT NULL
);
