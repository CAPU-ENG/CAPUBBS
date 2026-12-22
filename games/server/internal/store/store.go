// Package store persists room snapshots and finished matches in MySQL so a
// restart of the game service resumes every room.
package store

import (
	"context"
	"database/sql"
	_ "embed"
	"strings"
	"sync"
	"time"
)

//go:embed schema.sql
var Schema string

type snapshot struct {
	game  string
	state []byte
}

type Store struct {
	db *sql.DB

	mu      sync.Mutex
	pending map[string]*snapshot // room code -> latest snapshot, nil = delete
	wake    chan struct{}
	done    chan struct{}
}

func New(db *sql.DB) *Store {
	return &Store{db: db, pending: map[string]*snapshot{}, wake: make(chan struct{}, 1), done: make(chan struct{})}
}

// Migrate creates the game tables when they do not exist.
func (s *Store) Migrate(ctx context.Context) error {
	for _, stmt := range strings.Split(Schema, ";") {
		if strings.TrimSpace(stmt) == "" {
			continue
		}
		if _, err := s.db.ExecContext(ctx, stmt); err != nil {
			return err
		}
	}
	return nil
}

type RoomRow struct {
	Code  string
	Game  string
	State []byte
}

func (s *Store) LoadRooms(ctx context.Context) ([]RoomRow, error) {
	rows, err := s.db.QueryContext(ctx, "SELECT code, game, state FROM games_rooms")
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []RoomRow
	for rows.Next() {
		var r RoomRow
		if err := rows.Scan(&r.Code, &r.Game, &r.State); err != nil {
			return nil, err
		}
		out = append(out, r)
	}
	return out, rows.Err()
}

// SaveRoom queues a snapshot; only the latest snapshot per room is written.
func (s *Store) SaveRoom(game, code string, state []byte) {
	s.mu.Lock()
	s.pending[code] = &snapshot{game: game, state: state}
	s.mu.Unlock()
	s.signal()
}

func (s *Store) DeleteRoom(code string) {
	s.mu.Lock()
	s.pending[code] = nil
	s.mu.Unlock()
	s.signal()
}

func (s *Store) signal() {
	select {
	case s.wake <- struct{}{}:
	default:
	}
}

// Run writes queued snapshots until ctx ends, then flushes what is left.
func (s *Store) Run(ctx context.Context, logf func(string, ...any)) {
	defer close(s.done)
	for {
		select {
		case <-ctx.Done():
			s.flush(context.Background(), logf)
			return
		case <-s.wake:
			s.flush(ctx, logf)
			// Coalesce bursts of updates.
			select {
			case <-ctx.Done():
			case <-time.After(200 * time.Millisecond):
			}
		}
	}
}

// Wait blocks until Run has flushed and returned.
func (s *Store) Wait() { <-s.done }

func (s *Store) flush(ctx context.Context, logf func(string, ...any)) {
	s.mu.Lock()
	batch := s.pending
	s.pending = map[string]*snapshot{}
	s.mu.Unlock()
	for code, snap := range batch {
		var err error
		if snap == nil {
			_, err = s.db.ExecContext(ctx, "DELETE FROM games_rooms WHERE code = ?", code)
		} else {
			_, err = s.db.ExecContext(ctx,
				"INSERT INTO games_rooms (code, game, state, updated_at) VALUES (?, ?, ?, ?) "+
					"ON DUPLICATE KEY UPDATE game = VALUES(game), state = VALUES(state), updated_at = VALUES(updated_at)",
				code, snap.game, snap.state, time.Now().Unix())
		}
		if err != nil {
			logf("store: room %s: %v", code, err)
		}
	}
}

type MatchPlayer struct {
	Username string
	Score    int
	Rank     int
}

// SaveMatch records a finished match with its full review log.
func (s *Store) SaveMatch(ctx context.Context, game, room string, startedAt, finishedAt time.Time, players []MatchPlayer, record []byte) error {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	res, err := tx.ExecContext(ctx,
		"INSERT INTO games_matches (game, room_code, started_at, finished_at, player_count, record) VALUES (?, ?, ?, ?, ?, ?)",
		game, room, startedAt.Unix(), finishedAt.Unix(), len(players), record)
	if err != nil {
		return err
	}
	id, err := res.LastInsertId()
	if err != nil {
		return err
	}
	for _, p := range players {
		if _, err := tx.ExecContext(ctx,
			"INSERT INTO games_match_players (match_id, username, score, `rank`) VALUES (?, ?, ?, ?)",
			id, p.Username, p.Score, p.Rank); err != nil {
			return err
		}
	}
	return tx.Commit()
}
