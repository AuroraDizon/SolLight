package main

import (
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestLinkTitle(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Write([]byte(`{"title":"A Very Good Video","author_name":"Some Channel"}`))
	}))
	defer srv.Close()
	old := oembedAt["youtube"]
	oembedAt["youtube"] = srv.URL + "/?url="
	defer func() { oembedAt["youtube"] = old }()
	it := linkItem(historyItem{Kind: "watch", Title: "YouTube", Detail: "https://www.youtube.com/watch?v=abc123"}, true)
	if it.Title != "A Very Good Video" || it.Detail != "YouTube · Some Channel" || it.URL == "" {
		t.Fatalf("got %+v", it)
	}
	// not yet looked up: the site's name, never the address
	it = linkItem(historyItem{Kind: "watch", Title: "Twitch", Detail: "https://www.twitch.tv/somebody"}, false)
	if it.Title != "Twitch" || it.Detail != "" {
		t.Fatalf("got %+v", it)
	}
	it = linkItem(historyItem{Kind: "watch", Title: "Twitch", Detail: "https://www.twitch.tv/somebody"}, true)
	if it.Title != "somebody on Twitch" {
		t.Fatalf("got %+v", it)
	}
	it = linkItem(historyItem{Kind: "watch", Title: "example.com", Detail: "https://example.com/films/My%20Holiday.mp4"}, true)
	if it.Title != "My Holiday" {
		t.Fatalf("got %+v", it)
	}
	// ordinary entries untouched
	x := historyItem{Kind: "watch", Title: "Show", Detail: "S01E02"}
	if linkItem(x, true) != x {
		t.Fatal("changed a normal entry")
	}
}
