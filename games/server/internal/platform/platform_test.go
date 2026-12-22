package platform

import "testing"

func TestRegistryAcrossGames(t *testing.T) {
	g := NewRegistry()
	a, err := g.Open("dixit", "u")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := g.Open("angel", "u"); err == nil {
		t.Fatal("one account opened two rooms")
	}
	b, err := g.Open("angel", "v")
	if err != nil || a == b {
		t.Fatalf("codes %s %s: %v", a, b, err)
	}
	if err := g.Claim("u", b); err == nil {
		t.Fatal("claimed a second room")
	}
	if code, game := g.Current("v"); code != b || game != "angel" {
		t.Fatalf("current %s %s", code, game)
	}
	g.Close(a)
	if code, _ := g.Current("u"); code != "" {
		t.Fatal("still in a closed room")
	}
	if err := g.Claim("u", b); err != nil {
		t.Fatal(err)
	}
}
