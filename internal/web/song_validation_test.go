package web

import (
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestInspectSongMediaAcceptsAudioResponses(t *testing.T) {
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if got := r.Header.Get("Range"); got != "bytes=0-4095" {
			t.Fatalf("Range = %q, want bytes=0-4095", got)
		}
		w.Header().Set("Content-Type", "audio/mpeg")
		w.Header().Set("Content-Range", "bytes 0-2/300000")
		w.WriteHeader(http.StatusPartialContent)
		_, _ = w.Write([]byte{'I', 'D', '3'})
	}))
	defer upstream.Close()

	inspection := inspectSongMedia(upstream.URL, "jamendo", "200", upstream.Client())
	if !inspection.valid {
		t.Fatal("inspection should accept a playable audio response")
	}
	if inspection.size != 300000 {
		t.Fatalf("size = %d, want 300000", inspection.size)
	}
	if inspection.bitrate != "12 kbps" {
		t.Fatalf("bitrate = %q, want 12 kbps", inspection.bitrate)
	}
}

func TestInspectSongMediaRejectsNonAudioResponses(t *testing.T) {
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		_, _ = w.Write([]byte("<html>login required</html>"))
	}))
	defer upstream.Close()

	inspection := inspectSongMedia(upstream.URL, "jamendo", "200", upstream.Client())
	if inspection.valid {
		t.Fatal("inspection should reject an HTML response")
	}
}
