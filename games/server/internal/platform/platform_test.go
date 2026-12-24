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
	if got := g.Current("v"); len(got) != 1 || got[0] != (Room{b, "angel"}) {
		t.Fatalf("current %v", got)
	}
	g.Close(a)
	if len(g.Current("u")) != 0 {
		t.Fatal("still in a closed room")
	}
	if err := g.Claim("u", b); err != nil {
		t.Fatal(err)
	}
}

// A game set apart leaves its players free for one other game, both ways round.
func TestGameSetApart(t *testing.T) {
	g := NewRegistry("angel")
	wait, err := g.Open("angel", "u")
	if err != nil {
		t.Fatal(err)
	}
	play, err := g.Open("dixit", "u")
	if err != nil {
		t.Fatal(err)
	}
	if got := g.Current("u"); len(got) != 2 || got[0] != (Room{play, "dixit"}) || got[1] != (Room{wait, "angel"}) {
		t.Fatalf("%v", got)
	}
	for _, game := range []string{"angel", "dixit"} {
		if _, err := g.Open(game, "u"); err == nil {
			t.Fatalf("second %s room", game)
		}
		other, err := g.Open(game, "host-"+game)
		if err != nil {
			t.Fatal(err)
		}
		if g.Claim("u", other) == nil {
			t.Fatalf("claimed a second %s room", game)
		}
	}
	// Leaving one room does not touch the other, nor does closing it.
	g.Release("u", play)
	if got := g.Current("u"); len(got) != 1 || got[0].Code != wait {
		t.Fatalf("%v", got)
	}
	if err := g.Claim("u", play); err != nil {
		t.Fatal(err)
	}
	g.Close(wait)
	if got := g.Current("u"); len(got) != 1 || got[0].Code != play {
		t.Fatalf("%v", got)
	}

	again := NewRegistry("angel")
	again.Restore("angel", wait, []string{"u"})
	again.Restore("dixit", play, []string{"u"})
	if len(again.Current("u")) != 2 {
		t.Fatal("a room was lost in the restart")
	}
}
