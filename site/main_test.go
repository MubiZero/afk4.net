package main

import (
	"io/fs"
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

// Страница клуба (afk4.net/clubs/<адрес>): одна страница на язык под правилом _redirects, API и хранилище
// картинок разрешены в CSP, данные из API в разметку попадают только текстом.
func TestClubPageIsServedForEveryClubAddress(t *testing.T) {
	dist := buildSite(t)
	redirects := read(t, filepath.Join(dist, "_redirects"))
	for _, dir := range []string{"", "tg/", "en/"} {
		page := read(t, filepath.Join(dist, dir+"clubs", "index.html"))
		for _, want := range []string{`data-api="https://api.afk4.net"`, `data-text="{`, `src="/club.js"`, `data-tail="/` + dir + `clubs/"`} {
			if !strings.Contains(page, want) {
				t.Errorf("%sclubs/index.html is missing %s", dir, want)
			}
		}
		rule := "/" + dir + "clubs/* /" + dir + "clubs/ 200\n"
		if !strings.Contains(redirects, rule) {
			t.Errorf("_redirects is missing %q: %s", rule, redirects)
		}
	}
	// Такую цель Cloudflare Pages отбрасывает как бесконечный круг, и адрес открывает главную.
	if strings.Contains(redirects, "index.html") {
		t.Errorf("_redirects must point at folders, not index.html: %s", redirects)
	}
	if !strings.Contains(redirects, "/s/* /s/ 200\n") {
		t.Errorf("_redirects is missing the QR rule: %s", redirects)
	}
	headers := read(t, filepath.Join(dist, "_headers"))
	if !strings.Contains(headers, "img-src 'self' https://api.afk4.net https://updates.afk4.net;") {
		t.Errorf("CSP must let club logos and photos in from the API and the media storage: %s", headers)
	}
	script := read(t, filepath.Join("static", "club.js"))
	if strings.Contains(script, "innerHTML") || strings.Contains(script, "insertAdjacentHTML") {
		t.Error("club.js must put API data on the page as text only")
	}
}

// Ссылка tel: для html/template «небезопасна» и превращалась в #ZgotmplZ: телефон не нажимался нигде.
func TestPhoneIsAClickableLinkOnEveryPage(t *testing.T) {
	dist := buildSite(t)
	for _, path := range htmlPages(t, dist) {
		if strings.Contains(read(t, path), "ZgotmplZ") {
			t.Errorf("%s: a link was rejected by html/template", path)
		}
	}
	if !strings.Contains(read(t, filepath.Join(dist, "index.html")), `href="tel:`) {
		t.Error("the home page must link the phone number")
	}
}

func htmlPages(t *testing.T, dist string) []string {
	t.Helper()
	var pages []string
	err := filepath.WalkDir(dist, func(path string, entry fs.DirEntry, err error) error {
		if err == nil && strings.HasSuffix(path, ".html") {
			pages = append(pages, path)
		}
		return err
	})
	if err != nil {
		t.Fatal(err)
	}
	return pages
}

// Без 404.html Cloudflare Pages отдаёт на неверный адрес главную с кодом 200.
func TestUnknownAddressesAndSearchRobotsGetTheirOwnFiles(t *testing.T) {
	dist := buildSite(t)
	sitemap := read(t, filepath.Join(dist, "sitemap.xml"))
	for _, dir := range []string{"", "tg/", "en/"} {
		missing := read(t, filepath.Join(dist, dir+"404.html"))
		if !strings.Contains(missing, `content="noindex"`) || strings.Contains(missing, `rel="canonical"`) || strings.Contains(missing, `rel="alternate"`) {
			t.Errorf("%s404.html must stay out of the index and must not redirect by language", dir)
		}
		page := read(t, filepath.Join(dist, dir+"download.html"))
		address := "https://afk4.net/" + dir + "download.html"
		if !strings.Contains(page, `<link rel="canonical" href="`+address+`">`) {
			t.Errorf("%sdownload.html has no canonical address", dir)
		}
		if !strings.Contains(sitemap, "<loc>"+address+"</loc>") {
			t.Errorf("sitemap is missing %s", address)
		}
	}
	if strings.Contains(sitemap, "404") || strings.Contains(sitemap, "/clubs/") {
		t.Errorf("sitemap lists pages that are not pages: %s", sitemap)
	}
	if robots := read(t, filepath.Join(dist, "robots.txt")); !strings.Contains(robots, "Sitemap: https://afk4.net/sitemap.xml") {
		t.Errorf("robots.txt: %s", robots)
	}
}

// Тексты сайта обещают только то, что программа уже умеет (docs/operations/public-site.md).
func TestCopyMatchesWhatTheProgramDoes(t *testing.T) {
	for _, lang := range langs {
		c := load[Content]("content/" + lang + ".json")
		for _, group := range c.Home.Inside.Groups {
			for _, item := range group.Items {
				if group.Status == "have" && strings.Contains(item, "QR") {
					t.Errorf("%s: the app that scans the QR is not released, but %q is listed as available", lang, item)
				}
				if strings.Contains(item, "SMS") && !strings.Contains(item, "Telegram") && group.Status == "have" {
					t.Errorf("%s: staff sign in with a PIN, not an SMS code: %q", lang, item)
				}
			}
		}
		if strings.Contains(c.Home.Board.Guest.Text, "QR") {
			t.Errorf("%s: the guest screen block is marked as available and promises QR", lang)
		}
		if !strings.Contains(c.Scan.Steps[0], "PIN") && !strings.Contains(c.Scan.Steps[0], "ПИН") {
			t.Errorf("%s: /s/ must start with the way that works today: %q", lang, c.Scan.Steps[0])
		}
	}
}

// Ошибка формы открывает контакты тут же: окно закрывает страницу, «рядом» ничего не было.
func TestContactErrorsOfferOtherWaysInsideTheForm(t *testing.T) {
	page := read(t, filepath.Join(buildSite(t), "index.html"))
	start := strings.Index(page, "data-contact")
	form := page[start : start+strings.Index(page[start:], "</form>")]
	for _, want := range []string{`data-limit="`, `data-invalid="`, "data-form-alt", `href="https://t.me/`, `href="tel:`} {
		if !strings.Contains(form, want) {
			t.Errorf("contact form is missing %s", want)
		}
	}
}
