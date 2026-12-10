# Демо-версия АРМ Тьютора (GitHub Pages)

Статическая копия веб-интерфейса для показа без установки: https://gulzhanni.github.io/applied-is-project-2026/

* `site/index.html`, `app.js`, `i18n.js`, `styles.css` — тот же интерфейс, что в `app/web/` (с переключателем языка ҚАЗ / РУС / ENG).
* `site/mock.js` — перехватывает запросы к `/api` и отвечает из `data.js`; формула индекса риска,
  правила П1/П2, оповещения, уведомления, роли (401/403) повторяют логику бэкенда.
* `site/data.js` — срез настоящего API после `seed.py` (`python demo/export_snapshot.py`).
* `site/swagger/` — Swagger UI со схемой OpenAPI бэкенда (только просмотр).

Изменения в демо хранятся в браузере (localStorage). Полная версия — `docker-compose up --build`.

Можно открыть и без интернета: скачайте папку `demo/site` и откройте `index.html` двойным щелчком.
