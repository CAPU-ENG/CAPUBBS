// Package cards loads the card catalogue. Card images live on the CDN; the
// manifest maps card ids to files under a base URL.
package cards

import (
	"encoding/json"
	"errors"
	"fmt"
	"hash/fnv"
	"net/http"
	"os"
	"strconv"
	"strings"
)

type Card struct {
	ID    string `json:"id"`
	Src   string `json:"src"`
	Thumb string `json:"thumb"`
}

type manifestFile struct {
	Base   string            `json:"base"`
	Assets map[string]string `json:"assets"`
	Cards  []struct {
		ID    string `json:"id"`
		File  string `json:"file"`
		Thumb string `json:"thumb"`
	} `json:"cards"`
}

type Catalogue struct {
	ids    []string
	cards  map[string]Card
	assets map[string]string
}

// Assets are the artwork URLs shown outside the deck, such as the banner.
func (c *Catalogue) Assets() map[string]string {
	out := make(map[string]string, len(c.assets))
	for name, url := range c.assets {
		out[name] = url
	}
	return out
}

func (c *Catalogue) IDs() []string { return c.ids }
func (c *Catalogue) Len() int      { return len(c.ids) }

func (c *Catalogue) Card(id string) Card {
	if card, ok := c.cards[id]; ok {
		return card
	}
	return Card{ID: id}
}

func (c *Catalogue) add(card Card) error {
	if card.ID == "" {
		return errors.New("card without id")
	}
	if _, dup := c.cards[card.ID]; dup {
		return fmt.Errorf("duplicate card id %q", card.ID)
	}
	c.ids = append(c.ids, card.ID)
	c.cards[card.ID] = card
	return nil
}

// Load reads a manifest. baseOverride, when set, replaces the manifest's base
// URL (handy for pointing at a different CDN domain). With no base anywhere,
// cards fall back to localPrefix, served by this process from the manifest's
// own directory; the second result reports that case.
func Load(path, baseOverride, localPrefix string) (*Catalogue, bool, error) {
	raw, err := os.ReadFile(path)
	if err != nil {
		return nil, false, err
	}
	var m manifestFile
	if err := json.Unmarshal(raw, &m); err != nil {
		return nil, false, fmt.Errorf("parse %s: %w", path, err)
	}
	base := strings.TrimSpace(m.Base)
	if baseOverride != "" {
		base = baseOverride
	}
	local := base == ""
	if local {
		base = localPrefix
	}
	base = strings.TrimRight(base, "/") + "/"
	c := &Catalogue{cards: map[string]Card{}, assets: map[string]string{}}
	for name, file := range m.Assets {
		if file != "" {
			c.assets[name] = base + file
		}
	}
	for _, e := range m.Cards {
		thumb := e.Thumb
		if thumb == "" {
			thumb = e.File
		}
		if err := c.add(Card{ID: e.ID, Src: base + e.File, Thumb: base + thumb}); err != nil {
			return nil, false, err
		}
	}
	return c, local, nil
}

// Placeholder builds n generated cards served by PlaceholderHandler, for local
// development before the real images are uploaded.
func Placeholder(n int, urlPrefix string) *Catalogue {
	urlPrefix = strings.TrimRight(urlPrefix, "/") + "/"
	c := &Catalogue{cards: map[string]Card{}, assets: map[string]string{}}
	for i := 1; i <= n; i++ {
		id := fmt.Sprintf("p%03d", i)
		src := urlPrefix + id + ".svg"
		_ = c.add(Card{ID: id, Src: src, Thumb: src})
	}
	return c
}

// PlaceholderHandler draws placeholder card /{id}.svg as a 2:3 SVG.
func PlaceholderHandler(w http.ResponseWriter, r *http.Request) {
	name := r.PathValue("name")
	id, ok := strings.CutSuffix(name, ".svg")
	if !ok || len(id) != 4 || id[0] != 'p' {
		http.NotFound(w, r)
		return
	}
	n, err := strconv.Atoi(id[1:])
	if err != nil {
		http.NotFound(w, r)
		return
	}
	h := fnv.New32a()
	_, _ = h.Write([]byte(id))
	hue := h.Sum32() % 360
	shapes := []string{
		`<circle cx="200" cy="250" r="110" fill="hsl(%d 70%% 80%%)"/>`,
		`<rect x="90" y="150" width="220" height="220" rx="24" fill="hsl(%d 70%% 80%%)" transform="rotate(12 200 260)"/>`,
		`<polygon points="200,110 330,380 70,380" fill="hsl(%d 70%% 80%%)"/>`,
		`<ellipse cx="200" cy="260" rx="150" ry="80" fill="hsl(%d 70%% 80%%)"/>`,
	}
	shape := fmt.Sprintf(shapes[n%len(shapes)], (hue+150)%360)
	w.Header().Set("Content-Type", "image/svg+xml")
	w.Header().Set("Cache-Control", "public, max-age=86400")
	fmt.Fprintf(w, `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 600" width="400" height="600">`+
		`<rect width="400" height="600" fill="hsl(%d 45%% 42%%)"/>%s`+
		`<text x="200" y="520" font-size="72" font-family="sans-serif" text-anchor="middle" fill="#fff">%d</text></svg>`,
		hue, shape, n)
}
