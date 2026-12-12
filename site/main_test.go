package main

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// Форма связи (аудит 2026-12, находка 56): отправка не виснет без предела и не оставляет запасного пути,
// который CSP всё равно запретил бы (form-action 'self' при адресе API на другом домене).
func buildSite(t *testing.T) string {
	t.Helper()
	dist := filepath.Join(t.TempDir(), "dist")
	build(".", dist)
	return dist
}

func read(t *testing.T, path string) string {
	t.Helper()
	data, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	return string(data)
}

func TestContactFormHasNoCrossOriginNativeFallback(t *testing.T) {
	dist := buildSite(t)
	page := read(t, filepath.Join(dist, "index.html"))

	start := strings.Index(page, "data-contact")
	if start < 0 {
		t.Fatal("contact form is missing from the home page")
	}
	form := page[strings.LastIndex(page[:start], "<form") : start+strings.Index(page[start:], ">")]
	if strings.Contains(form, "action=") {
		t.Errorf("form must not carry a native action that the CSP blocks: %s", form)
	}
	if !strings.Contains(form, `data-endpoint="https://api.afk4.net/api/public/contact"`) {
		t.Errorf("form must hand its endpoint to the script: %s", form)
	}
	headers := read(t, filepath.Join(dist, "_headers"))
	if !strings.Contains(headers, "form-action 'self'") || !strings.Contains(headers, "connect-src 'self' https://api.afk4.net") {
		t.Errorf("CSP must allow the API only through connect-src: %s", headers)
	}
}

func TestContactSubmitIsAbortedAfterATimeout(t *testing.T) {
	script := read(t, filepath.Join("static", "app.js"))

	for _, want := range []string{"new AbortController()", "controller.abort()", "signal: controller", "clearTimeout(timer)", "SEND_TIMEOUT_MS"} {
		if !strings.Contains(script, want) {
			t.Errorf("app.js is missing %q: a hung API would keep the submit button disabled", want)
		}
	}
	if strings.Contains(script, "form.action") {
		t.Error("app.js must read the endpoint from data-endpoint, not from a native form action")
	}
}
