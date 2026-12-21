-- Game platform tables. They live beside the forum tables but are only
-- written by the game service.

CREATE TABLE IF NOT EXISTS games_rooms (
  code CHAR(8) NOT NULL,
  game VARCHAR(20) NOT NULL,
  state MEDIUMBLOB NOT NULL,
  updated_at BIGINT UNSIGNED NOT NULL,
  PRIMARY KEY (code)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS games_matches (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  game VARCHAR(20) NOT NULL,
  room_code CHAR(8) NOT NULL,
  started_at BIGINT UNSIGNED NOT NULL,
  finished_at BIGINT UNSIGNED NOT NULL,
  player_count TINYINT UNSIGNED NOT NULL,
  record MEDIUMBLOB NOT NULL,
  PRIMARY KEY (id),
  KEY finished_at (finished_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS games_match_players (
  match_id BIGINT UNSIGNED NOT NULL,
  username VARCHAR(30) COLLATE utf8mb4_unicode_ci NOT NULL,
  score INT NOT NULL,
  `rank` TINYINT UNSIGNED NOT NULL,
  PRIMARY KEY (match_id, username),
  KEY username (username)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
