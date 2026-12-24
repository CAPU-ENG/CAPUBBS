package httpapi

import (
	"bytes"
	"encoding/json"
	"errors"
	"io"
	"mime"
	"net/http"

	"capubbs/games/internal/platform"
)

func (s *Server) createAngelRoom(w http.ResponseWriter, r *http.Request, user string) {
	code, err := s.Angels.Create(user)
	if err != nil {
		s.fail(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"code": code})
}

func (s *Server) getAngelRoom(w http.ResponseWriter, r *http.Request, user string) {
	v, err := s.Angels.View(user, r.PathValue("code"))
	if err != nil {
		s.fail(w, err)
		return
	}
	writeJSON(w, http.StatusOK, v)
}

func (s *Server) angelAction(w http.ResponseWriter, r *http.Request, user string) {
	var body struct {
		To   string `json:"to"`
		Wish string `json:"wish"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 8<<10)).Decode(&body); err != nil && !errors.Is(err, io.EOF) {
		writeError(w, http.StatusBadRequest, "请求格式错误")
		return
	}
	code := r.PathValue("code")
	m := s.Angels
	var err error
	switch r.PathValue("action") {
	case "join":
		err = m.Join(user, code)
	case "leave":
		err = m.Leave(user, code)
	case "dissolve":
		err = m.Dissolve(user, code)
	case "remove":
		err = m.Remove(user, code, body.To)
	case "wish":
		err = m.Wish(user, code, body.Wish)
	case "draw":
		err = m.Draw(user, code)
	case "confirm":
		err = m.Confirm(user, code)
	default:
		err = platform.Errorf(http.StatusNotFound, "接口不存在")
	}
	if err != nil {
		s.fail(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
}

// angelCSV sends the host the summary as a file.
func (s *Server) angelCSV(w http.ResponseWriter, r *http.Request, user string) {
	code := r.PathValue("code")
	var file bytes.Buffer
	if err := s.Angels.WriteCSV(user, code, &file); err != nil {
		s.fail(w, err)
		return
	}
	name := "国王与天使-" + platform.NormalizeCode(code) + ".csv"
	w.Header().Set("Content-Type", "text/csv; charset=utf-8")
	w.Header().Set("Content-Disposition", mime.FormatMediaType("attachment", map[string]string{"filename": name}))
	w.Header().Set("Cache-Control", "no-store")
	_, _ = file.WriteTo(w)
}

func (s *Server) angelSocket(w http.ResponseWriter, r *http.Request, user string) {
	sub, err := s.Angels.Subscribe(user, r.PathValue("code"))
	if err != nil {
		s.fail(w, err)
		return
	}
	defer s.Angels.Unsubscribe(sub)
	s.serveSocket(w, r, user, sub.C)
}
