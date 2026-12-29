// Генератор публичного сайта afk4.net (docs/operations/public-site.md): страницы на трёх языках в site/dist.
// Go, html/template и embed, без внешних зависимостей: сайт должен открываться на плохом канале клуба.
//
//	cd site && go run .
package main

import (
	"embed"
	"encoding/json"
	"fmt"
	"html/template"
	"io/fs"
	"log"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"time"
)

//go:embed templates/*.gohtml static content/*.json
var assets embed.FS

var langs = []string{"ru", "tg", "en"}

var pages = []string{"index", "download", "code-signing", "privacy", "play", "clubs", notFound}

// notFound — 404.html в каталоге языка: Cloudflare Pages берёт ближайший, без него отдаёт главную с кодом 200.
const notFound = "404"

// siteURL — адрес сайта для canonical, hreflang и sitemap.
const siteURL = "https://afk4.net"

// Seat — одно место на карте зала (пример на выдуманном клубе).
type Seat struct {
	N       string
	State   string
	Seconds int
}

var seats = []Seat{
	{"01", "play", 2592}, {"02", "free", 0}, {"03", "play", 1214}, {"04", "play", 5410},
	{"05", "play", 289}, {"06", "free", 0}, {"07", "play", 3300}, {"08", "offline", 0},
	{"09", "play", 905}, {"10", "play", 4120}, {"11", "free", 0}, {"12", "play", 1750},
}

type Feature struct{ Title, Body, When string }

type Content struct {
	HTMLLang string
	LangName string
	Nav      struct{ Home, Download, Demo, Contact, Features, Signing, Privacy, Panel, Play string }
	Meta     struct{ Title, Description string }
	Footer   struct{ Tagline, License, Contact, Product, Docs, Made, Windows string }
	Download struct {
		Title, Lead, Button, ButtonNote, RequirementsTitle string
		Requirements                                       []string
		ChangesTitle, ChangesLead                          string
		Changes                                            []Feature
		DataTitle, DataBody, UninstallTitle                string
		UninstallSteps                                     []string
		UninstallLeftovers                                 string
	}
	Signing struct {
		Title, Lead, Attribution, WhatTitle, WhatBody, RolesTitle string
		Roles                                                     []Feature
		ProcessTitle                                              string
		Process                                                   []string
		PrivacyTitle, PrivacyBody                                 string
	}
	Privacy struct {
		Title, Updated string
		Sections       []Feature
	}
	// Play — страница для игрока: что такое AFK4.NET для гостя клуба и как сесть за ПК.
	Play struct {
		Title, Lead string
		Points      []Feature
		AppTitle    string
		AppBody     string
		AppSoon     string
		ForClubs    string
	}
	// Scan — что видит человек, который отсканировал QR с экрана ПК камерой телефона без приложения.
	Scan struct {
		Title, Lead string
		Steps       []string
		More        string
	}
	// Club — страница клуба afk4.net/clubs/<адрес>: данные приходят из API в браузере, строки берёт club.js.
	Club     ClubText
	NotFound struct{ Title, Lead, Home string }
	Home     Home
}

// ClubText — строки страницы клуба. Уходят в club.js одним JSON в data-атрибуте: {name}, {count} и
// подобное подставляет скрипт, формы множественного числа выбирает Intl.PluralRules (нет формы: other).
type ClubText struct {
	Title           string            `json:"title"`
	Description     string            `json:"description"`
	PageTitle       string            `json:"pageTitle"`
	PageDescription string            `json:"pageDescription"`
	Loading         string            `json:"loading"`
	NoScript        string            `json:"noScript"`
	NotFoundTitle   string            `json:"notFoundTitle"`
	NotFoundBody    string            `json:"notFoundBody"`
	ErrorTitle      string            `json:"errorTitle"`
	ErrorBody       string            `json:"errorBody"`
	Retry           string            `json:"retry"`
	Home            string            `json:"home"`
	Halls           string            `json:"halls"`
	NoHalls         string            `json:"noHalls"`
	Hours           string            `json:"hours"`
	HoursUnknown    string            `json:"hoursUnknown"`
	DayOff          string            `json:"dayOff"`
	AllDay          string            `json:"allDay"`
	EveryDay        string            `json:"everyDay"`
	Weekdays        []string          `json:"weekdays"`
	Zones           string            `json:"zones"`
	Seats           map[string]string `json:"seats"`
	Prices          string            `json:"prices"`
	PricesUnknown   string            `json:"pricesUnknown"`
	Tariffs         string            `json:"tariffs"`
	Packages        string            `json:"packages"`
	PerHour         string            `json:"perHour"`
	Bonus           string            `json:"bonus"`
	PackageHours    string            `json:"packageHours"`
	ExpiresIn       map[string]string `json:"expiresIn"`
	HoursShort      string            `json:"hoursShort"`
	MinutesShort    string            `json:"minutesShort"`
	PhotoAlt        string            `json:"photoAlt"`
	Reviews         string            `json:"reviews"`
	ReviewsEmpty    string            `json:"reviewsEmpty"`
	ReviewsError    string            `json:"reviewsError"`
	ReviewHidden    string            `json:"reviewHidden"`
	Rating          string            `json:"rating"`
	ReviewCount     map[string]string `json:"reviewCount"`
	NoRating        string            `json:"noRating"`
	ClubReply       string            `json:"clubReply"`
	AppButton       string            `json:"appButton"`
	Back            string            `json:"back"`
}

type Tile struct{ Title, Text string }

type Group struct {
	Title, Status string
	Items         []string
}

type Home struct {
	Choose struct {
		Title string
		Items []string
	}
	Hero struct {
		Title, Lead, NameLine, Write, Demo, ImageAlt string
	}
	Board struct {
		Label, Synthetic, Have, Planned string
		Map                             struct {
			Tile
			Free, Left, Offline, PC, Hint string
			Actions                       struct{ Lock, Unlock, Message string }
			Sent                          string
		}
		Till struct {
			Tile
			Lines           []struct{ Name, Price string }
			Total, Currency string
		}
		Guest struct {
			Tile
			ImageAlt string
		}
		App struct {
			Tile
			Booking, TopUp, Scan, Balance, Club string
			Features                            []string
		}
		Telegram struct {
			Tile
			Messages []string
		}
		Offline struct {
			Tile
			Button, ButtonBack, On, Off, CashOnly, Counting string
		}
		Cache struct {
			Tile
			Done, Pcs, Internet, Admin, Once string
		}
		Langs struct {
			Tile
			Phrases struct{ Tg, Ru, En string }
		}
		Soon struct {
			Tile
			Items []string
		}
	}
	Inside struct {
		Title, Lead string
		Groups      []Group
	}
	UI struct {
		PaletteOpen, PalettePlaceholder, PaletteHint, PaletteEmpty, Next, Language, Menu string
	}
	How struct {
		Title string
		Steps []Feature
		CTA   string
	}
	Open    struct{ Title, Body, Link string }
	Contact struct {
		Title, Lead, Name, Phone, Send, Sending, Sent, Error, Cta, PopupTitle, PopupLead, Close string
		Channels, Telegram, Call, Email, Wait, Limit, Invalid                                   string
	}
}

type Links struct {
	Links struct {
		Repo, Releases, Members, Owner, Demo, Signpath, SignpathFoundation, Email, Panel, App string
	}
	Contacts struct {
		Telegram, TelegramHandle string
		// Phone — ссылка tel:. html/template считает эту схему опасной и подставляет #ZgotmplZ,
		// поэтому тип явно говорит, что значение из нашего links.json можно класть в href.
		Phone      template.URL
		PhoneShown string
	}
	ContactEndpoint string
	// PublicApi — откуда страница клуба читает каталог и отзывы (GET, CORS только для сайта);
	// PublicMedia — откуда приходят логотипы и фото клубов. Оба попадают в CSP.
	PublicApi   string
	PublicMedia string
}

// LangLink — ссылка переключателя языка.
type LangLink struct {
	Code, HTMLLang, Name, Href string
	Current                    bool
}

// View — всё, что нужно шаблону страницы.
type View struct {
	Lang     string
	Page     string
	C        *Content
	L        Links
	Seats    []Seat
	Switcher []LangLink
	Title    string
	Desc     string
	Alts     []LangLink
	Year     int
	// ClubJSON — строки страницы клуба для club.js (только на ней).
	ClubJSON string
}

func prefix(lang string) string {
	if lang == "ru" {
		return "/"
	}
	return "/" + lang + "/"
}

func href(lang, page string) string {
	switch page {
	case "index":
		return prefix(lang)
	case "clubs":
		// Одна страница на все клубы: адрес клуба дописывается после /clubs/ (правило в _redirects).
		return prefix(lang) + "clubs/"
	}
	return prefix(lang) + page + ".html"
}

// pageFile — куда ложится страница: клубная лежит в clubs/index.html, чтобы её отдавало правило /clubs/*.
func pageFile(dir, page string) string {
	if page == "clubs" {
		return filepath.Join(dir, "clubs", "index.html")
	}
	return filepath.Join(dir, page+".html")
}

// origin — схема и хост адреса («https://api.afk4.net»); пусто, если адрес не задан или кривой.
func origin(raw string) string {
	u, err := url.Parse(raw)
	if err != nil || u.Scheme == "" || u.Host == "" {
		return ""
	}
	return u.Scheme + "://" + u.Host
}

// sources — 'self' и перечисленные источники без повторов, строкой для CSP.
func sources(origins ...string) string {
	out := "'self'"
	seen := map[string]bool{}
	for _, o := range origins {
		if o == "" || seen[o] {
			continue
		}
		seen[o] = true
		out += " " + o
	}
	return out
}

func clock(total int) string {
	h, m, s := total/3600, total%3600/60, total%60
	if h > 0 {
		return fmt.Sprintf("%d:%02d:%02d", h, m, s)
	}
	return fmt.Sprintf("%02d:%02d", m, s)
}

func sumLines(lines []struct{ Name, Price string }) int {
	total := 0
	for _, line := range lines {
		var n int
		fmt.Sscanf(line.Price, "%d", &n)
		total += n
	}
	return total
}

func must(err error) {
	if err != nil {
		log.Fatal(err)
	}
}

func load[T any](name string) T {
	var out T
	raw, err := assets.ReadFile(name)
	must(err)
	must(json.Unmarshal(raw, &out))
	return out
}

func copyEmbedded(dir, dst string) {
	must(fs.WalkDir(assets, dir, func(path string, d fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		rel := strings.TrimPrefix(strings.TrimPrefix(path, dir), "/")
		target := filepath.Join(dst, rel)
		if d.IsDir() {
			return os.MkdirAll(target, 0o755)
		}
		data, err := assets.ReadFile(path)
		if err != nil {
			return err
		}
		return os.WriteFile(target, data, 0o644)
	}))
}

func copyFile(src, dst string) {
	data, err := os.ReadFile(src)
	must(err)
	must(os.WriteFile(dst, data, 0o644))
}

func main() {
	root := "."
	if _, err := os.Stat("templates"); err != nil {
		root = "site"
	}
	build(root, filepath.Join(root, "dist"))
}

// build собирает сайт в dist; root — каталог site, откуда берутся токены и бренд родительского репозитория.
func build(root, dist string) {
	must(os.RemoveAll(dist))

	links := load[Links]("content/links.json")
	contents := map[string]*Content{}
	for _, lang := range langs {
		c := load[Content]("content/" + lang + ".json")
		// Разделы с пометкой when=form описывают форму связи: пока у сайта нет адреса в API (contactEndpoint), их нет.
		if links.ContactEndpoint == "" {
			kept := c.Privacy.Sections[:0]
			for _, section := range c.Privacy.Sections {
				if section.When != "form" {
					kept = append(kept, section)
				}
			}
			c.Privacy.Sections = kept
		}
		contents[lang] = &c
	}

	funcs := template.FuncMap{
		"href":   href,
		"clock":  clock,
		"sum":    sumLines,
		"icon":   icon,
		"cicon":  cicon,
		"anchor": func(lang, a string) string { return href(lang, "index") + "#" + a },
		"mail":   func(s string) string { return strings.TrimPrefix(s, "mailto:") },
		"host":   func(s string) string { return strings.TrimPrefix(s, "https://") },
		"seq":    func(items []Seat, n int) []Seat { return items[:n] },
	}
	base := template.Must(template.New("base").Funcs(funcs).ParseFS(assets, "templates/layout.gohtml"))

	for _, lang := range langs {
		c := contents[lang]
		dir := dist
		if lang != "ru" {
			dir = filepath.Join(dist, lang)
		}
		must(os.MkdirAll(dir, 0o755))
		for _, page := range pages {
			t := template.Must(template.Must(base.Clone()).ParseFS(assets, "templates/"+page+".gohtml"))
			view := View{Lang: lang, Page: page, C: c, L: links, Seats: seats, Year: time.Now().Year()}
			switch page {
			case "index":
				view.Title, view.Desc = c.Meta.Title, c.Meta.Description
			case "download":
				view.Title, view.Desc = c.Download.Title+" · AFK4.NET", c.Meta.Description
			case "code-signing":
				view.Title, view.Desc = c.Signing.Title+" · AFK4.NET", c.Meta.Description
			case "privacy":
				view.Title, view.Desc = c.Privacy.Title+" · AFK4.NET", c.Meta.Description
			case "play":
				view.Title, view.Desc = c.Play.Title, c.Play.Lead
			case notFound:
				view.Title, view.Desc = c.NotFound.Title+" · AFK4.NET", c.Meta.Description
			case "clubs":
				// Общие заголовок и описание: имя клуба подставляет club.js, когда клуб загрузится.
				view.Title, view.Desc = c.Club.Title, c.Club.Description
				text, err := json.Marshal(c.Club)
				must(err)
				view.ClubJSON = string(text)
			}
			for _, other := range langs {
				oc := contents[other]
				target := page
				if page == notFound {
					target = "index" // переключатель языка со страницы «не найдено» ведёт на главную
				}
				link := LangLink{Code: other, HTMLLang: oc.HTMLLang, Name: oc.LangName, Href: href(other, target), Current: other == lang}
				view.Switcher = append(view.Switcher, link)
			}
			out := pageFile(dir, page)
			must(os.MkdirAll(filepath.Dir(out), 0o755))
			file, err := os.Create(out)
			must(err)
			must(t.ExecuteTemplate(file, "layout", view))
			must(file.Close())
		}
	}

	buildScan(dist, links, contents)
	buildSearchFiles(dist, contents)

	copyEmbedded("static", dist)
	// Токены и логотип берём из канона продукта, а не копируем руками: сайт идёт за ними.
	copyFile(filepath.Join(root, "..", "packages", "tokens", "tokens.css"), filepath.Join(dist, "tokens.css"))
	copyFile(filepath.Join(root, "..", "brand", "afk4-logo-horizontal.svg"), filepath.Join(dist, "img", "logo.svg"))
	copyFile(filepath.Join(root, "..", "brand", "afk4-icon.svg"), filepath.Join(dist, "img", "favicon.svg"))
	// Форма связи и страница клуба ходят в API по другому адресу: его, и только его, разрешаем в connect-src.
	// Логотипы и фото клубов приходят из API (готовые эмблемы) и из хранилища файлов: их хосты в img-src.
	connect := sources(origin(links.ContactEndpoint), origin(links.PublicApi))
	images := sources(origin(links.PublicApi), origin(links.PublicMedia))
	headers := "/*\n  X-Content-Type-Options: nosniff\n  Referrer-Policy: strict-origin-when-cross-origin\n" +
		"  Content-Security-Policy: default-src 'self'; img-src " + images + "; style-src 'self'; script-src 'self'; connect-src " + connect + "; form-action 'self'; base-uri 'self'; frame-ancestors 'none'\n"
	must(os.WriteFile(filepath.Join(dist, "_headers"), []byte(headers), 0o644))
	// QR на экране ПК ведёт на afk4.net/s/<код>. Приложение перехватывает ссылку само; у кого его
	// нет, тот попадает на одну страницу с подсказкой, как сесть (код в адресе ей не нужен).
	// Страница клуба afk4.net/clubs/<адрес> (и /tg/clubs/…, /en/clubs/…) тоже одна на все клубы:
	// адрес клуба club.js берёт из пути и спрашивает API.
	// Цель это папка, а не index.html: правило «/s/* → /s/index.html» Cloudflare Pages считает
	// бесконечным кругом и молча отбрасывает.
	redirects := "/s/* /s/ 200\n"
	for _, lang := range langs {
		redirects += prefix(lang) + "clubs/* " + prefix(lang) + "clubs/ 200\n"
	}
	must(os.WriteFile(filepath.Join(dist, "_redirects"), []byte(redirects), 0o644))
	fmt.Printf("site built: %d languages × %d pages → %s\n", len(langs), len(pages), dist)
}

// buildSearchFiles пишет sitemap.xml и robots.txt. В карте только настоящие страницы: клубная одна на
// все клубы, а 404 не адрес.
func buildSearchFiles(dist string, contents map[string]*Content) {
	var sitemap strings.Builder
	sitemap.WriteString(`<?xml version="1.0" encoding="UTF-8"?>` + "\n" +
		`<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">` + "\n")
	for _, page := range pages {
		if page == "clubs" || page == notFound {
			continue
		}
		for _, lang := range langs {
			sitemap.WriteString("  <url>\n    <loc>" + siteURL + href(lang, page) + "</loc>\n")
			for _, other := range langs {
				sitemap.WriteString(`    <xhtml:link rel="alternate" hreflang="` + contents[other].HTMLLang + `" href="` + siteURL + href(other, page) + `"/>` + "\n")
			}
			sitemap.WriteString("  </url>\n")
		}
	}
	sitemap.WriteString("</urlset>\n")
	must(os.WriteFile(filepath.Join(dist, "sitemap.xml"), []byte(sitemap.String()), 0o644))
	must(os.WriteFile(filepath.Join(dist, "robots.txt"), []byte("User-agent: *\nAllow: /\nSitemap: "+siteURL+"/sitemap.xml\n"), 0o644))
}

// groupIcons — значки групп возможностей в том же порядке, что группы в content/*.json: один штрих, 24 px.
var groupIcons = []string{
	`<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>`,
	`<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>`,
	`<path d="M6 3h12v18l-3-2-3 2-3-2-3 2z"/><path d="M9 8h6M9 12h6"/>`,
	`<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c.6-3.6 3.2-5.5 6.5-5.5s5.9 1.9 6.5 5.5"/><path d="M16 4.6a3.5 3.5 0 0 1 0 6.8M18.5 14.8c1.6.8 2.7 2.4 3 5.2"/>`,
	`<rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4"/>`,
	`<path d="M4 20V10M10 20V4M16 20v-8M22 20H2"/>`,
	`<path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z"/><path d="M9 12l2 2 4-4"/>`,
	`<path d="M9 3v5M15 3v5M7 8h10v3a5 5 0 0 1-10 0zM12 16v5"/>`,
	`<rect x="7" y="2.5" width="10" height="19" rx="2.5"/><path d="M11 18.5h2"/>`,
	`<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1"/><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/>`,
	`<path d="M5 8h12v5a5 5 0 0 1-5 5h-2a5 5 0 0 1-5-5z"/><path d="M17 9h2a2 2 0 0 1 0 4h-2M8 3v2M12 3v2"/>`,
	`<path d="M12 3v12M7 11l5 5 5-5M4 21h16"/>`,
}

func icon(i int) template.HTML {
	if i < 0 || i >= len(groupIcons) {
		return ""
	}
	return template.HTML(`<svg class="gicon" viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">` + groupIcons[i] + `</svg>`)
}

// changeIcons — значки пунктов «Что установка меняет в Windows» в порядке content/*.json.
var changeIcons = []string{
	`<path d="M9 3v5M15 3v5M7 8h10v3a5 5 0 0 1-10 0zM12 16v5"/>`,
	`<rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4"/>`,
	`<path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z"/><path d="M9 12l2 2 4-4"/>`,
	`<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5M9 13h6M9 17h4"/>`,
	`<path d="M12 3v9"/><path d="M6.3 6.8a8 8 0 1 0 11.4 0"/>`,
	`<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>`,
}

func cicon(i int) template.HTML {
	if i < 0 || i >= len(changeIcons) {
		return ""
	}
	return template.HTML(`<svg class="gicon" viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">` + changeIcons[i] + `</svg>`)
}

// ScanView — страница /s/: три языка на одной странице, потому что язык человека с телефоном
// в руке неизвестен, а ссылка в QR одна.
type ScanView struct {
	Blocks []ScanBlock
	L      Links
	Year   int
}

type ScanBlock struct {
	Lang, HTMLLang, LangName string
	S                        struct {
		Title, Lead string
		Steps       []string
		More        string
	}
	PlayHref string
}

func buildScan(dist string, links Links, contents map[string]*Content) {
	view := ScanView{L: links, Year: time.Now().Year()}
	for _, lang := range []string{"tg", "ru", "en"} {
		c := contents[lang]
		block := ScanBlock{Lang: lang, HTMLLang: c.HTMLLang, LangName: c.LangName, PlayHref: href(lang, "play")}
		block.S.Title, block.S.Lead, block.S.Steps, block.S.More = c.Scan.Title, c.Scan.Lead, c.Scan.Steps, c.Scan.More
		view.Blocks = append(view.Blocks, block)
	}
	t := template.Must(template.New("scan").ParseFS(assets, "templates/scan.gohtml"))
	dir := filepath.Join(dist, "s")
	must(os.MkdirAll(dir, 0o755))
	file, err := os.Create(filepath.Join(dir, "index.html"))
	must(err)
	must(t.ExecuteTemplate(file, "scan", view))
	must(file.Close())
}
