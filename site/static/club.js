// Страница клуба afk4.net/clubs/<адрес> (docs/operations/public-site.md). Одна страница на все клубы: адрес клуба
// берётся из пути, данные из публичного API в момент просмотра (каталог клубов и отзывы, CORS только для сайта).
// Всё, что пришло из API, попадает на страницу только через textContent и атрибуты, разметкой не становится.
(function () {
  var box = document.querySelector('[data-club]');
  if (!box) return;

  var root = document.documentElement;
  var T = {};
  try { T = JSON.parse(box.getAttribute('data-text') || '{}'); } catch (e) {}
  var lang = box.getAttribute('data-lang') || 'ru';
  var api = (box.getAttribute('data-api') || '').replace(/\/+$/, '');
  // Сколько ждать API: на слабой связи клуба дольше обычного, но не бесконечно.
  var LOAD_TIMEOUT_MS = 15000;
  var REVIEWS_SHOWN = 5;
  var SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;
  var GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  // Как в приложении: таджикских правил чисел браузеры не знают, разряды и запятая у них как в русском.
  var numberLocale = lang === 'en' ? 'en' : 'ru';
  var SYMBOLS = { TJS: 'с.', USD: '$', EUR: '€', RUB: '₽' };

  var $ = function (selector) { return document.querySelector(selector); };
  var nameEl = $('[data-club-name]');
  var stateEl = $('[data-club-state]');
  var cityEl = $('[data-club-city]');
  var ratingEl = $('[data-club-rating]');
  var retryBtn = $('[data-club-retry]');
  var homeLink = $('[data-club-home]');
  var logoBox = $('[data-club-logo]');
  var placesBlock = $('[data-club-places-block]');
  var placesEl = $('[data-club-places]');
  var reviewsBlock = $('[data-club-reviews-block]');
  var reviewsState = $('[data-club-reviews-state]');
  var reviewsEl = $('[data-club-reviews]');

  function fill(template, values) {
    return String(template || '').replace(/\{(\w+)\}/g, function (match, key) {
      return values && values[key] != null ? String(values[key]) : match;
    });
  }

  // Формы множественного числа без Intl.PluralRules: старые браузеры его не знают, а правил всего три.
  function pluralCategory(n) {
    if (lang === 'en') return n === 1 ? 'one' : 'other';
    if (lang === 'ru') {
      var d = n % 10, h = n % 100;
      if (d === 1 && h !== 11) return 'one';
      if (d >= 2 && d <= 4 && (h < 12 || h > 14)) return 'few';
      return 'many';
    }
    return 'other';
  }
  function plural(forms, count) {
    forms = forms || {};
    return fill(forms[pluralCategory(count)] || forms.other || '{count}', { count: count });
  }

  function list(value) { return Array.isArray(value) ? value : []; }
  function text(value) { return value == null ? '' : String(value).trim(); }

  function node(tag, className, content) {
    var el = document.createElement(tag);
    if (className) el.className = className;
    if (content != null) el.textContent = content;
    return el;
  }
  function add(parent) {
    for (var i = 1; i < arguments.length; i++) {
      var child = arguments[i];
      if (child == null) continue;
      parent.appendChild(typeof child === 'string' ? document.createTextNode(child) : child);
    }
    return parent;
  }

  function pad(n) { return n < 10 ? '0' + n : String(n); }
  function hhmm(minuteOfDay) { return pad(Math.floor(minuteOfDay / 60)) + ':' + pad(minuteOfDay % 60); }
  function parseTime(value) {
    var match = /^(\d{1,2}):(\d{2})$/.exec(text(value));
    return match ? parseInt(match[1], 10) * 60 + parseInt(match[2], 10) : null;
  }

  function number(value, digits) {
    try {
      return new Intl.NumberFormat(numberLocale, { minimumFractionDigits: digits[0], maximumFractionDigits: digits[1] }).format(value);
    } catch (e) {
      return String(Math.round(value * 100) / 100);
    }
  }

  // Деньги как в приложении: минорные единицы с кодом валюты, «1 200 с.», дробь только когда она есть.
  function money(minorUnits, currencyCode) {
    var code = text(currencyCode).toUpperCase() || 'TJS';
    return number(Number(minorUnits) / 100, [0, 2]).replace('-', '\u2212') + ' ' + (SYMBOLS[code] || code);
  }

  function duration(seconds) {
    var total = Math.max(0, Math.floor(Number(seconds) / 60));
    var hours = Math.floor(total / 60), minutes = total % 60;
    if (hours === 0) return fill(T.minutesShort, { minutes: minutes });
    var out = fill(T.hoursShort, { hours: hours });
    return minutes ? out + ' ' + fill(T.minutesShort, { minutes: minutes }) : out;
  }

  // Часы одного дня: «10:00–23:00», «Круглосуточно» или «выходной»; null, если день не задан.
  function dayHours(day) {
    if (!day) return null;
    if (day.isClosed) return T.dayOff;
    var open = parseTime(day.openTime), close = parseTime(day.closeTime);
    if (open === null || close === null) return null;
    if (open === close || (open === 0 && close >= 23 * 60 + 59)) return T.allDay;
    return hhmm(open) + '–' + hhmm(close);
  }

  // Неделя строками: одинаковые дни подряд склеиваются («Пн–Пт 10:00–23:00»), вся неделя одинаковая — «Каждый день».
  function schedule(days) {
    var labels = [];
    for (var d = 1; d <= 7; d++) {
      var found = null;
      list(days).forEach(function (day) { if (day && day.dayOfWeek === d) found = day; });
      labels.push(dayHours(found));
    }
    var rows = [];
    var start = 0;
    for (var i = 1; i <= 7; i++) {
      if (i < 7 && labels[i] === labels[start]) continue;
      if (labels[start] !== null) {
        var names = list(T.weekdays);
        var span = start === 0 && i === 7 ? T.everyDay : names[start] + (i - 1 > start ? '–' + names[i - 1] : '');
        rows.push({ days: span, hours: labels[start] });
      }
      start = i;
    }
    return rows;
  }

  // Когда действует тариф: дни недели (биты с понедельника, 0 — каждый день) и окно часов в минутах суток.
  function tariffWindow(tariff) {
    var mask = Number(tariff.appliesOnDaysMask) || 0;
    var days = '';
    if (mask && (mask & 0x7f) !== 0x7f) {
      var names = [];
      for (var i = 0; i < 7; i++) if (mask & (1 << i)) names.push(list(T.weekdays)[i]);
      days = names.join(' ');
    }
    var from = tariff.appliesFromMinuteOfDay, to = tariff.appliesToMinuteOfDay;
    var hours = from != null && to != null && from !== to ? hhmm(from) + '–' + hhmm(to) : T.allDay;
    return days ? days + ' · ' + hours : hours;
  }

  // Картинка только с https: остальное (и то, что CSP не пустит) просто не показываем.
  function image(url, alt, className, width, height) {
    if (typeof url !== 'string' || !/^https:\/\//i.test(url)) return null;
    var img = document.createElement('img');
    img.className = className;
    img.alt = alt;
    img.width = width;
    img.height = height;
    img.loading = 'lazy';
    img.decoding = 'async';
    img.addEventListener('error', function () { if (img.parentNode) img.parentNode.removeChild(img); });
    img.src = url;
    return img;
  }

  function getJson(url) {
    var controller = typeof AbortController === 'function' ? new AbortController() : null;
    var timer = setTimeout(function () { if (controller) controller.abort(); }, LOAD_TIMEOUT_MS);
    var options = { headers: { Accept: 'application/json' }, credentials: 'omit', mode: 'cors' };
    if (controller) options.signal = controller.signal;
    return fetch(url, options).then(function (response) {
      clearTimeout(timer);
      if (!response.ok) throw new Error('HTTP ' + response.status);
      return response.json();
    }, function (error) {
      clearTimeout(timer);
      throw error;
    });
  }

  function show(state) {
    retryBtn.hidden = state !== 'error';
    homeLink.hidden = state !== 'error' && state !== 'missing';
    stateEl.hidden = state === 'ready';
    if (state !== 'ready') {
      placesBlock.hidden = true;
      reviewsBlock.hidden = true;
      ratingEl.hidden = true;
      cityEl.hidden = true;
      logoBox.hidden = true;
    }
    if (state === 'loading') {
      nameEl.textContent = T.title;
      stateEl.textContent = T.loading;
    } else if (state === 'missing') {
      nameEl.textContent = T.notFoundTitle;
      stateEl.textContent = T.notFoundBody;
      document.title = T.notFoundTitle + ' · AFK4.NET';
      // Пустой адрес не должен попасть в поиск как страница клуба.
      if (!$('meta[name="robots"]')) {
        var robots = document.createElement('meta');
        robots.name = 'robots';
        robots.content = 'noindex';
        document.head.appendChild(robots);
      }
    } else if (state === 'error') {
      nameEl.textContent = T.errorTitle;
      stateEl.textContent = T.errorBody;
    }
  }

  function renderRating(rating, count) {
    ratingEl.textContent = '';
    if (rating == null || !count) {
      ratingEl.textContent = T.noRating;
    } else {
      var star = node('span', 'club-star', '★');
      star.setAttribute('aria-hidden', 'true');
      add(ratingEl, star, ' ', fill(T.rating, { rating: number(Number(rating), [1, 1]) }) + ' · ' + plural(T.reviewCount, count));
    }
    ratingEl.hidden = false;
  }

  function priceRow(name, note, price) {
    var info = add(node('span', 'club-price-info'), node('span', 'club-price-name', name), note ? node('span', 'club-price-note', note) : null);
    return add(node('li', 'club-price'), info, node('span', 'club-price-value', price));
  }

  function renderPlace(place) {
    var card = node('article', 'club-place');
    var photos = list(place.photoUrls);
    var photo = image(photos[0] || place.coverImageUrl, fill(T.photoAlt, { name: text(place.name) }), 'club-photo', 640, 360);
    if (photo) {
      card.className += ' has-photo';
      photo.addEventListener('error', function () { card.className = 'club-place'; });
      add(card, photo);
    }
    var body = add(card, node('div', 'club-place-body')).lastChild;

    add(body, node('h3', 'club-place-name', text(place.name)));
    var address = [text(place.city), text(place.address)].filter(Boolean).join(', ');
    if (address) add(body, node('p', 'club-address', address));
    if (text(place.description)) add(body, node('p', 'club-desc', text(place.description)));

    add(body, node('h4', 'club-sub', T.hours));
    var rows = schedule(place.workingHours);
    if (!rows.length) {
      add(body, node('p', 'note', T.hoursUnknown));
    } else {
      var hours = node('dl', 'club-hours');
      rows.forEach(function (row) { add(hours, node('dt', null, row.days), node('dd', null, row.hours)); });
      add(body, hours);
    }

    var zones = list(place.zones);
    if (zones.length) {
      add(body, node('h4', 'club-sub', T.zones));
      var zoneList = node('ul', 'club-zones');
      zones.forEach(function (zone) {
        var parts = [text(zone.name), zone.seatCount ? plural(T.seats, zone.seatCount) : '', text(zone.hardwareSummary)];
        add(zoneList, node('li', null, parts.filter(Boolean).join(' · ')));
      });
      add(body, zoneList);
    }

    add(body, node('h4', 'club-sub', T.prices));
    var tariffs = list(place.tariffs), packages = list(place.packages);
    if (!tariffs.length && !packages.length) {
      add(body, node('p', 'note', T.pricesUnknown));
      return card;
    }
    if (tariffs.length) {
      add(body, node('h5', 'club-sub-small', T.tariffs));
      var tariffList = node('ul', 'club-prices');
      tariffs.forEach(function (tariff) {
        add(tariffList, priceRow(text(tariff.name), tariffWindow(tariff),
          fill(T.perHour, { price: money(tariff.pricePerHourMinorUnits, tariff.currencyCode) })));
      });
      add(body, tariffList);
    }
    if (packages.length) {
      add(body, node('h5', 'club-sub-small', T.packages));
      var packageList = node('ul', 'club-prices');
      packages.forEach(function (pack) {
        var note = [duration(pack.includedSeconds)];
        if (pack.bonusSeconds > 0) note.push(fill(T.bonus, { bonus: duration(pack.bonusSeconds) }));
        if (pack.expiresAfterDays > 0) note.push(plural(T.expiresIn, pack.expiresAfterDays));
        // Пакет с часами вне них не тратится: об этом говорим до покупки.
        var from = pack.appliesFromMinuteOfDay, to = pack.appliesToMinuteOfDay;
        if (from != null && to != null && from !== to) note.push(fill(T.packageHours, { from: hhmm(from), to: hhmm(to) }));
        add(packageList, priceRow(text(pack.name), note.join(' · '), money(pack.priceMinorUnits, pack.currencyCode)));
      });
      add(body, packageList);
    }
    return card;
  }

  function date(value) {
    var at = new Date(value);
    if (isNaN(at.getTime())) return '';
    try {
      return at.toLocaleDateString(lang === 'en' ? 'en-GB' : 'ru', { day: 'numeric', month: '2-digit', year: 'numeric' });
    } catch (e) {
      return at.toISOString().slice(0, 10);
    }
  }

  function renderReview(review) {
    var item = node('li', 'club-review');
    var stars = Math.max(0, Math.min(5, Math.round(Number(review.rating) || 0)));
    var starsEl = node('span', 'club-review-stars', new Array(stars + 1).join('★') + new Array(6 - stars).join('☆'));
    starsEl.setAttribute('aria-hidden', 'true');
    var head = add(node('p', 'club-review-head'),
      node('strong', null, text(review.authorName)), ' ', starsEl,
      node('span', 'club-sr', fill(T.rating, { rating: stars })), ' ',
      node('span', 'club-review-date', date(review.createdAtUtc)));
    add(item, head);
    if (review.commentHidden) add(item, node('p', 'note', T.reviewHidden));
    else if (text(review.comment)) add(item, node('p', 'club-review-text', text(review.comment)));
    if (text(review.clubReply)) {
      add(item, add(node('div', 'club-reply'), node('p', 'club-reply-title', T.clubReply), node('p', null, text(review.clubReply))));
    }
    return item;
  }

  function loadReviews(club) {
    reviewsEl.textContent = '';
    reviewsState.textContent = '';
    reviewsState.hidden = true;
    reviewsBlock.hidden = false;
    if (!GUID.test(text(club.organizationId))) {
      reviewsState.hidden = false;
      reviewsState.textContent = T.reviewsError;
      return;
    }
    getJson(api + '/api/public/organizations/' + text(club.organizationId) + '/reviews').then(function (page) {
      var items = list(page && page.items);
      if (page && page.rating != null) renderRating(page.rating, page.reviewCount);
      reviewsState.hidden = items.length > 0;
      reviewsState.textContent = items.length ? '' : T.reviewsEmpty;
      items.slice(0, REVIEWS_SHOWN).forEach(function (review) { reviewsEl.appendChild(renderReview(review)); });
    }).catch(function () {
      // Отзывы — дополнение: без них страница клуба всё равно полезна, оценка остаётся из каталога.
      reviewsState.hidden = false;
      reviewsState.textContent = T.reviewsError;
    });
  }

  function render(club) {
    var name = text(club.name);
    nameEl.textContent = name;
    document.title = fill(T.pageTitle, { name: name });
    var description = $('meta[name="description"]');
    if (description) description.setAttribute('content', fill(T.pageDescription, { name: name }));
    show('ready');

    var places = list(club.places);
    var cities = [];
    places.forEach(function (place) {
      var city = text(place.city);
      if (city && cities.indexOf(city) === -1) cities.push(city);
    });
    cityEl.textContent = cities.join(', ');
    cityEl.hidden = cities.length === 0;

    logoBox.textContent = '';
    var logo = image(club.logoUrl, '', 'club-logo-img', 96, 96);
    if (logo) add(logoBox, logo);
    logoBox.hidden = !logo;

    renderRating(club.rating, club.reviewCount);

    placesEl.textContent = '';
    if (!places.length) add(placesEl, node('p', 'note', T.noHalls));
    places.forEach(function (place) { add(placesEl, renderPlace(place)); });
    placesBlock.hidden = false;
  }

  // Адрес клуба из пути: /clubs/<адрес>, /tg/clubs/<адрес>, /en/clubs/<адрес>.
  var tail = root.getAttribute('data-tail') || '/clubs/';
  var rest = location.pathname.indexOf(tail) === 0 ? location.pathname.slice(tail.length) : '';
  try { rest = decodeURIComponent(rest.replace(/\/+$/, '')); } catch (e) { rest = ''; }
  var slug = rest.toLowerCase();

  if (!SLUG.test(slug) || slug.length > 63) {
    show('missing');
    return;
  }

  // Переключатель языка и альтернативные адреса ведут на этот же клуб, а не на пустую страницу.
  [].slice.call(document.querySelectorAll('a[hreflang], link[rel="alternate"][hreflang]')).forEach(function (link) {
    var href = link.getAttribute('href') || '';
    if (/\/clubs\/$/.test(href)) link.setAttribute('href', href + slug);
  });

  function load() {
    show('loading');
    if (!api) {
      show('error');
      return;
    }
    getJson(api + '/api/public/organizations?slug=' + encodeURIComponent(slug) + '&query=' + encodeURIComponent(slug)).then(function (clubs) {
      var club = null;
      list(clubs).forEach(function (entry) {
        if (entry && text(entry.slug).toLowerCase() === slug) club = entry;
      });
      if (!club) {
        show('missing');
        return;
      }
      render(club);
      loadReviews(club);
    }).catch(function () { show('error'); });
  }

  retryBtn.addEventListener('click', load);
  load();
})();
