// Command games runs the CAPUBBS game platform served under /games.
package main

import (
	"context"
	"database/sql"
	"errors"
	"log"
	"net/http"
	"os"
	"os/signal"
	"path/filepath"
	"strconv"
	"strings"
	"syscall"
	"time"

	_ "github.com/go-sql-driver/mysql"

	"capubbs/games/internal/angel"
	"capubbs/games/internal/auth"
	"capubbs/games/internal/cards"
	"capubbs/games/internal/httpapi"
	"capubbs/games/internal/platform"
	"capubbs/games/internal/rooms"
	"capubbs/games/internal/store"
)

func env(key, def string) string {
	if v := strings.TrimSpace(os.Getenv(key)); v != "" {
		return v
	}
	return def
}

func envInt(key string, def int) int {
	v, err := strconv.Atoi(env(key, ""))
	if err != nil {
		return def
	}
	return v
}

func envBool(key string, def bool) bool {
	v, err := strconv.ParseBool(env(key, ""))
	if err != nil {
		return def
	}
	return v
}

func main() {
	logf := log.Printf
	dsn := env("GAMES_DB_DSN", "")
	if dsn == "" {
		log.Fatal("GAMES_DB_DSN is required, e.g. user:pass@tcp(127.0.0.1:3306)/capubbs_games")
	}
	db, err := sql.Open("mysql", dsn)
	if err != nil {
		log.Fatal(err)
	}
	db.SetMaxOpenConns(envInt("GAMES_DB_MAX_CONNS", 10))
	db.SetConnMaxLifetime(5 * time.Minute)
	pingCtx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	if err := db.PingContext(pingCtx); err != nil {
		log.Fatalf("database: %v", err)
	}
	cancel()

	st := store.New(db)
	if envBool("GAMES_AUTO_MIGRATE", false) {
		if err := st.Migrate(context.Background()); err != nil {
			log.Fatalf("migrate: %v", err)
		}
	}

	var deck *cards.Catalogue
	placeholders := false
	cardDir := ""
	if manifest := env("GAMES_DIXIT_MANIFEST", ""); manifest != "" {
		local := false
		deck, local, err = cards.Load(manifest, env("GAMES_CARD_BASE", ""), "/games/cards/")
		if err != nil {
			log.Fatalf("cards: %v", err)
		}
		if local {
			cardDir = filepath.Dir(manifest)
			logf("cards: no CDN base configured, serving %d cards from %s", deck.Len(), cardDir)
		} else {
			logf("cards: %d cards", deck.Len())
		}
	} else {
		placeholders = true
		deck = cards.Placeholder(envInt("GAMES_PLACEHOLDER_CARDS", 120), "/games/api/dixit/placeholder/")
		logf("cards: no manifest configured, using %d placeholder cards", deck.Len())
	}

	forumAPI := env("GAMES_FORUM_API_URL", "")
	if forumAPI == "" {
		logf("login: GAMES_FORUM_API_URL is not set, nobody can sign in")
	}
	forum := auth.NewForum(forumAPI)

	idle := time.Duration(envInt("GAMES_IDLE_MINUTES", 30)) * time.Minute
	allowBots := envBool("GAMES_ALLOW_BOTS", false)
	if allowBots {
		logf("bots: enabled, hosts can fill seats with 机器人")
	}
	reg := platform.NewRegistry(angel.GameID)
	avatars := auth.NewAvatars(forum)
	mgr := rooms.NewManager(reg, deck, avatars, st, idle, allowBots, logf)
	saved, err := st.LoadRooms(context.Background())
	if err != nil {
		log.Fatalf("load rooms: %v", err)
	}
	byGame := map[string][]store.RoomRow{}
	for _, row := range saved {
		byGame[row.Game] = append(byGame[row.Game], row)
	}
	mgr.Restore(byGame[rooms.GameID])
	angels := angel.NewManager(reg, avatars, st, logf)
	angels.Restore(byGame[angel.GameID])
	logf("restored %d rooms", len(saved))

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	storeCtx, stopStore := context.WithCancel(context.Background())
	go st.Run(storeCtx, logf)
	go mgr.RunJanitor(ctx)
	go angels.RunJanitor(ctx)

	var origins []string
	if v := env("GAMES_ORIGIN_PATTERNS", ""); v != "" {
		origins = strings.Split(v, ",")
	}
	api := &httpapi.Server{
		Auth:           auth.New(forum, logf),
		Registry:       reg,
		Rooms:          mgr,
		Angels:         angels,
		WebDir:         env("GAMES_WEB_DIR", "../web/dist"),
		Forum:          forum,
		AssetBase:      strings.TrimRight(env("GAMES_ASSET_BASE", ""), "/"),
		ForumBase:      strings.TrimRight(env("GAMES_FORUM_BASE", ""), "/"),
		CardDir:        cardDir,
		CookieDomain:   strings.ToLower(strings.TrimPrefix(env("GAMES_COOKIE_DOMAIN", ""), ".")),
		OriginPatterns: origins,
		Placeholders:   placeholders,
		Logf:           logf,
	}
	srv := &http.Server{
		Addr:              env("GAMES_ADDR", ":8090"),
		Handler:           api.Handler(),
		ReadHeaderTimeout: 10 * time.Second,
	}
	go func() {
		logf("listening on %s", srv.Addr)
		if err := srv.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
			log.Fatal(err)
		}
	}()

	<-ctx.Done()
	logf("shutting down")
	mgr.Stop()
	shutdownCtx, cancelShutdown := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancelShutdown()
	_ = srv.Shutdown(shutdownCtx)
	stopStore()
	st.Wait()
}
