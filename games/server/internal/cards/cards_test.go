package cards

import (
	"os"
	"path/filepath"
	"testing"
)

func writeManifest(t *testing.T, body string) string {
	t.Helper()
	path := filepath.Join(t.TempDir(), "dixit.json")
	if err := os.WriteFile(path, []byte(body), 0o600); err != nil {
		t.Fatal(err)
	}
	return path
}

func TestLoadUsesManifestBase(t *testing.T) {
	path := writeManifest(t, `{"base":"https://cdn.example.com/cards","cards":[
		{"id":"a","file":"a.webp","thumb":"a.t.webp"},
		{"id":"b","file":"b.webp"}]}`)
	c, local, err := Load(path, "", "/games/cards/")
	if err != nil {
		t.Fatal(err)
	}
	if local || c.Len() != 2 {
		t.Fatalf("local %v len %d", local, c.Len())
	}
	if got := c.Card("a"); got.Src != "https://cdn.example.com/cards/a.webp" || got.Thumb != "https://cdn.example.com/cards/a.t.webp" {
		t.Fatalf("card a %+v", got)
	}
	// A missing thumb falls back to the full image.
	if got := c.Card("b"); got.Thumb != "https://cdn.example.com/cards/b.webp" {
		t.Fatalf("card b %+v", got)
	}
}

func TestLoadOverrideAndLocalFallback(t *testing.T) {
	path := writeManifest(t, `{"base":"https://cdn.example.com/cards","cards":[{"id":"a","file":"a.webp"}]}`)
	c, local, err := Load(path, "https://other.example.com/x/", "/games/cards/")
	if err != nil {
		t.Fatal(err)
	}
	if local || c.Card("a").Src != "https://other.example.com/x/a.webp" {
		t.Fatalf("local %v src %q", local, c.Card("a").Src)
	}

	path = writeManifest(t, `{"base":"  ","cards":[{"id":"a","file":"a.webp"}]}`)
	c, local, err = Load(path, "", "/games/cards/")
	if err != nil {
		t.Fatal(err)
	}
	if !local || c.Card("a").Src != "/games/cards/a.webp" {
		t.Fatalf("local %v src %q", local, c.Card("a").Src)
	}
}

func TestLoadRejectsDuplicateAndEmptyIDs(t *testing.T) {
	path := writeManifest(t, `{"cards":[{"id":"a","file":"a.webp"},{"id":"a","file":"b.webp"}]}`)
	if _, _, err := Load(path, "https://x/", "/games/cards/"); err == nil {
		t.Fatal("duplicate id accepted")
	}
	path = writeManifest(t, `{"cards":[{"id":"","file":"a.webp"}]}`)
	if _, _, err := Load(path, "https://x/", "/games/cards/"); err == nil {
		t.Fatal("empty id accepted")
	}
}

func TestPlaceholderCatalogue(t *testing.T) {
	c := Placeholder(3, "/games/api/dixit/placeholder")
	if c.Len() != 3 || c.Card("p002").Src != "/games/api/dixit/placeholder/p002.svg" {
		t.Fatalf("placeholder %+v", c.Card("p002"))
	}
}
