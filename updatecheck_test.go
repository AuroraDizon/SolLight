package main

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"
)

// "Check for updates" asks GitHub again, the apps' own checks don't each time, and no answer is never
// passed off as "nothing newer".
func TestUpdateCheckIsFresh(t *testing.T) {
	asked, status, tag := 0, 200, "v9.0.0"
	gh := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		asked++
		w.WriteHeader(status)
		json.NewEncoder(w).Encode(map[string]any{"tag_name": tag})
	}))
	defer gh.Close()
	wasAPI, wasAcct := githubAPI, acct
	defer func() { githubAPI, acct, upd.out = wasAPI, wasAcct, nil }()
	acct = &Accounts{}
	githubAPI, acct.d.Settings.UpdateRepo, upd.out = gh.URL, "someone/project", nil

	check := func(q, latest string, n int, wantErr bool) {
		t.Helper()
		rec := httptest.NewRecorder()
		(&Hub{}).update(rec, httptest.NewRequest("GET", "/hub/update"+q, nil))
		var j struct{ Latest, Error string }
		json.Unmarshal(rec.Body.Bytes(), &j)
		if j.Latest != latest || asked != n || (j.Error != "") != wantErr {
			t.Fatalf("latest %q, asked %d, error %q; want %q, %d, %v", j.Latest, asked, j.Error, latest, n, wantErr)
		}
	}
	older := func(d time.Duration) { upd.at = time.Now().Add(-d) }

	check("", "9.0.0", 1, false)
	tag = "v9.0.1"
	check("?fresh=1", "9.0.0", 1, false) // pressed again and again: once a minute is enough
	older(2 * time.Minute)
	check("", "9.0.0", 1, false)
	check("?fresh=1", "9.0.1", 2, false)
	older(2 * time.Hour)
	status = 403 // GitHub's limit
	check("", "", 3, true)
	check("", "", 3, true)
	older(2 * time.Minute)
	status = 200
	check("", "9.0.1", 4, false)
}
