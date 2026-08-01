package web

import (
	"bytes"
	"encoding/json"
	"html/template"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/gin-gonic/gin"
	"github.com/guohuiyuan/music-lib/model"
)

func newTestTemplate(t *testing.T) *template.Template {
	t.Helper()

	return template.Must(template.New("").Funcs(template.FuncMap{
		"artistTokens":       splitArtistTokens,
		"albumID":            songAlbumID,
		"playlistDetailURL":  playlistDetailURL,
		"playlistExtraValue": playlistExtraValue,
		"tojson": func(v interface{}) string {
			if v == nil {
				return ""
			}
			b, err := json.Marshal(v)
			if err != nil {
				return ""
			}
			return string(b)
		},
	}).ParseFS(templateFS,
		"templates/pages/*.html",
		"templates/partials/*.html",
	))
}

func TestRenderIndexUsesMinimalDownloaderShell(t *testing.T) {
	gin.SetMode(gin.TestMode)

	router := gin.New()
	router.SetHTMLTemplate(newTestTemplate(t))
	router.GET(RoutePrefix, func(c *gin.Context) {
		renderIndex(c, []model.Song{{
			ID:     "track-1",
			Source: "qq",
			Name:   "Track",
			Artist: "Artist",
			Extra:  map[string]string{"size": "4 MB"},
		}}, nil, "Track", []string{"qq"}, "", "song", "", "", "", false, "", nil)
	})

	req := httptest.NewRequest("GET", RoutePrefix, nil)
	rec := httptest.NewRecorder()
	router.ServeHTTP(rec, req)

	body := rec.Body.String()
	if rec.Code != 200 {
		t.Fatalf("status = %d, want 200", rec.Code)
	}
	for _, want := range []string{
		"data-download-link",
		"id=\"cookieModal\"",
		"id=\"source-selector\"",
		"TuneFlow",
	} {
		if !strings.Contains(body, want) {
			t.Fatalf("rendered html missing %q: %s", want, body)
		}
	}
	for _, unwanted := range []string{"APlayer", "videogen", "player-bar", "openCollectionManager"} {
		if strings.Contains(body, unwanted) {
			t.Fatalf("rendered html still contains removed surface %q", unwanted)
		}
	}
}

func TestIndexLoadsOnlySmallDownloaderAssets(t *testing.T) {
	content, err := templateFS.ReadFile("templates/pages/index.html")
	if err != nil {
		t.Fatalf("ReadFile(index.html): %v", err)
	}
	html := string(content)
	for _, want := range []string{
		"{{.Root}}/style.css",
		"{{.Root}}/app.js",
		"{{.Root}}/vendor/fontawesome/css/all.min.css",
		`{{template "modals" .}}`,
	} {
		if !strings.Contains(html, want) {
			t.Fatalf("index.html missing %q", want)
		}
	}
	for _, unwanted := range []string{
		"{{.Root}}/vendor/aplayer/APlayer.min.css",
		"{{.Root}}/vendor/aplayer/APlayer.min.js",
		"{{.Root}}/videogen.css",
		"{{.Root}}/videogen.js",
	} {
		if strings.Contains(html, unwanted) {
			t.Fatalf("index.html should not load heavy asset %q", unwanted)
		}
	}
}

func TestSongListRendersDownloadMetadata(t *testing.T) {
	var output bytes.Buffer
	err := newTestTemplate(t).ExecuteTemplate(&output, "song_list", gin.H{
		"Root":    RoutePrefix,
		"Keyword": "Track",
		"Result": []model.Song{{
			ID:     "track-1",
			Source: "qq",
			Name:   "Track",
			Artist: "Artist",
			Album:  "Album",
			Extra:  map[string]string{"size": "55 MB"},
		}},
		"TotalCount": 1,
		"TotalPages": 1,
		"Page":       1,
		"PageStart":  1,
		"PageEnd":    1,
	})
	if err != nil {
		t.Fatalf("ExecuteTemplate(song_list): %v", err)
	}

	body := output.String()
	for _, want := range []string{
		"class=\"song-row\"",
		"data-size=\"55 MB\"",
		"class=\"song-table-header\"",
		"class=\"song-art",
		"class=\"song-album\"",
		"class=\"download-button\"",
		"download?id=",
		"album=Album",
	} {
		if !strings.Contains(body, want) {
			t.Fatalf("song list missing %q: %s", want, body)
		}
	}
}

func TestSearchBoxKeepsSongSearchAndSourceSelection(t *testing.T) {
	content, err := templateFS.ReadFile("templates/partials/search_box.html")
	if err != nil {
		t.Fatalf("ReadFile(search_box.html): %v", err)
	}
	html := string(content)
	for _, want := range []string{
		"action=\"{{.Root}}/search\"",
		"name=\"type\" value=\"song\"",
		"name=\"sources\"",
		"id=\"source-selector\"",
		"source-selector is-collapsed",
		"id=\"source-summary\"",
		"id=\"source-preview\"",
	} {
		if !strings.Contains(html, want) {
			t.Fatalf("search_box.html missing %q", want)
		}
	}
	if strings.Contains(html, "输入歌曲名称或粘贴平台链接") {
		t.Fatal("search_box.html should not render the oversized search placeholder")
	}
	for _, unwanted := range []string{
		"openCollectionManager",
		"openLocalMusicPage",
		"goToPlaylistCategories",
		"每日推荐",
	} {
		if strings.Contains(html, unwanted) {
			t.Fatalf("search_box.html still contains removed action %q", unwanted)
		}
	}
}

func TestCookieModalKeepsManualAndQRLogin(t *testing.T) {
	content, err := templateFS.ReadFile("templates/partials/modals.html")
	if err != nil {
		t.Fatalf("ReadFile(modals.html): %v", err)
	}
	html := string(content)
	for _, want := range []string{
		"data-cookie-input=",
		"type=\"password\"",
		"onclick=\"clearSavedCookie('",
		"id=\"setting-download-dir\"",
		"id=\"setting-download-filename-template\"",
		"onclick=\"startQRLogin('qq')\"",
		"id=\"qrLoginModal\"",
		"id=\"qrLoginCanvas\"",
		"id=\"qrLoginSMSPanel\"",
	} {
		if !strings.Contains(html, want) {
			t.Fatalf("modals.html missing %q", want)
		}
	}
}

func TestAppJSKeepsDownloaderAndCookieFlows(t *testing.T) {
	content, err := templateFS.ReadFile("templates/static/js/app.js")
	if err != nil {
		t.Fatalf("ReadFile(app.js): %v", err)
	}
	js := string(content)
	for _, want := range []string{
		"async function requestLocalDownload(link)",
		"target.searchParams.set('save_local', '1')",
		"async function saveCookies()",
		"async function startQRLogin(source)",
		"async function sendSodaSMSCode()",
		"async function validateSodaSMSCode()",
		"function drawQRCodeToCanvas(text, canvas)",
		"function clearSavedCookie(source)",
		"function focusSearch()",
		"let cookieSnapshot = {}",
		"已保存，粘贴新 Cookie 可替换",
		"input.value.trim() || String(cookieSnapshot[source] || '')",
		"sizeBytes >= 50 * 1024 * 1024",
		"const RESULT_VALIDATION_CONCURRENCY = 4;",
		"async function validateSearchResults()",
		"API_ROOT + '/inspect?'",
		"row.remove();",
	} {
		if !strings.Contains(js, want) {
			t.Fatalf("app.js missing %q", want)
		}
	}
	for _, unwanted := range []string{
		"APlayer",
		"DownloadManager",
		"function navigateTo",
		"function togglePlayPause",
		"function openCollectionManager",
		"input.value = String(cookies",
	} {
		if strings.Contains(js, unwanted) {
			t.Fatalf("app.js still contains removed runtime %q", unwanted)
		}
	}
}

func TestDownloaderStylesFitNarrowScreens(t *testing.T) {
	content, err := templateFS.ReadFile("templates/static/css/style.css")
	if err != nil {
		t.Fatalf("ReadFile(style.css): %v", err)
	}
	css := string(content)
	for _, want := range []string{
		".app-shell {",
		".song-row {",
		".song-table-header",
		".query-field input",
		".source-summary-bar",
		"-webkit-text-security: disc",
		"counter-reset: song",
		"counter(song, decimal-leading-zero)",
		".modal-overlay {",
		"@media (max-width: 520px)",
		".toast-container {",
	} {
		if !strings.Contains(css, want) {
			t.Fatalf("style.css missing %q", want)
		}
	}
}
