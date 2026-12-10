/* АРМ Тьютора — переключатель языка интерфейса (қазақша / русский / English).
 *
 * Исходные строки интерфейса написаны на русском в app.js и index.html. Этот модуль
 * переводит DOM «на лету»: MutationObserver ловит каждый новый текстовый узел и атрибуты
 * placeholder / title / aria-label, а оригинал хранится в WeakMap, поэтому язык можно
 * переключать сколько угодно раз без перезагрузки страницы. Данные из БД (ФИО, группы,
 * тексты писем) не переводятся — только интерфейс, названия дисциплин и сообщения API.
 */
"use strict";
(function () {
  const LANGS = { kk: { label: "ҚАЗ", locale: "kk-KZ", html: "kk" }, ru: { label: "РУС", locale: "ru-RU", html: "ru" }, en: { label: "ENG", locale: "en-GB", html: "en" } };
  let lang = localStorage.getItem("lang");
  if (!LANGS[lang]) lang = "ru";

  /* ------------------------------------------------------------ словарь: [ru, kk, en] */
  const ROWS = [
    // каркас, навигация
    ["АРМ Тьютора — Раннее оповещение", "Тьютор АЖО — Ерте ескерту", "Tutor Workstation — Early Warning"],
    ["АРМ Тьютора", "Тьютор АЖО", "Tutor Workstation"],
    ["Дашборд", "Басқару тақтасы", "Dashboard"],
    ["Студенты", "Студенттер", "Students"],
    ["Оповещения", "Ескертулер", "Alerts"],
    ["Журнал", "Журнал", "Gradebook"],
    ["Уведомления", "Хабарламалар", "Notifications"],
    ["Группы", "Топтар", "Groups"],
    ["Группы и кураторы", "Топтар мен кураторлар", "Groups and curators"],
    ["Настройки", "Баптаулар", "Settings"],
    ["Настройки модуля", "Модуль баптаулары", "Module settings"],
    ["О системе", "Жүйе туралы", "About"],
    ["Вариант 14 · 2026", "14-нұсқа · 2026", "Variant 14 · 2026"],
    ["API · Swagger UI ↗", "API · Swagger UI ↗", "API · Swagger UI ↗"],
    ["Исходный код · GitHub ↗", "Бастапқы код · GitHub ↗", "Source code · GitHub ↗"],
    ["Меню", "Мәзір", "Menu"],
    ["Поиск студента…", "Студентті іздеу…", "Search student…"],
    ["⟳ Пересчитать риск", "⟳ Тәуекелді қайта есептеу", "⟳ Recalculate risk"],
    ["Тема", "Тақырып (түс)", "Theme"],
    ["Выйти", "Шығу", "Log out"],
    ["Язык", "Тіл", "Language"],
    // вход
    ["Система раннего оповещения об отчислении", "Оқудан шығарылу туралы ерте ескерту жүйесі", "Early warning system for student dropout"],
    ["Логин", "Логин", "Username"],
    ["Пароль", "Құпиясөз", "Password"],
    ["Войти", "Кіру", "Sign in"],
    ["Демо-стенд: admin / tutor / curator (пароли — в README репозитория)", "Демо-стенд: admin / tutor / curator (құпиясөздер — репозиторийдің README файлында)", "Demo stand: admin / tutor / curator (passwords are in the repository README)"],
    ["Демо-версия · быстрый вход", "Демо-нұсқа · жылдам кіру", "Demo version · quick sign-in"],
    ["Данные работают в браузере (без сервера). Полная версия с FastAPI и Swagger:", "Деректер браузерде жұмыс істейді (серверсіз). FastAPI және Swagger бар толық нұсқа:", "Data lives in your browser (no server). Full version with FastAPI and Swagger:"],
    ["сбросить демо-данные", "демо-деректерді қалпына келтіру", "reset demo data"],
    // роли
    ["Администратор системы", "Жүйе әкімшісі", "System administrator"],
    ["Тьютор кафедры ИС", "АЖ кафедрасының тьюторы", "IS department tutor"],
    ["Администратор", "Әкімші", "Administrator"],
    ["Тьютор", "Тьютор", "Tutor"],
    ["Куратор", "Куратор", "Curator"],
    ["Кураторы", "Кураторлар", "Curators"],
    ["куратор", "куратор", "curator"],
    ["студент", "студент", "student"],
    // уровни, статусы, правила
    ["Критический", "Критикалық", "Critical"],
    ["Высокий", "Жоғары", "High"],
    ["Средний", "Орташа", "Medium"],
    ["Низкий", "Төмен", "Low"],
    ["высокий", "жоғары", "high"],
    ["средний", "орташа", "medium"],
    ["нет данных", "дерек жоқ", "no data"],
    ["Нет данных", "Дерек жоқ", "No data"],
    ["Новое", "Жаңа", "New"],
    ["В работе", "Жұмыста", "In progress"],
    ["Закрыто", "Жабылды", "Closed"],
    ["Пропущено более 30% занятий", "Сабақтардың 30%-дан астамы босатылды", "Missed more than 30% of classes"],
    ["Три двойки подряд", "Қатарынан үш «2»", "Three 2s in a row"],
    ["П1 · пропуски > 30%", "П1 · босату > 30%", "R1 · absences > 30%"],
    ["П2 · три двойки подряд", "П2 · қатарынан үш «2»", "R2 · three 2s in a row"],
    ["Был", "Келді", "Present"],
    ["Опозд.", "Кешікті", "Late"],
    ["Н/б", "Жоқ", "Absent"],
    ["Уваж.", "Себепті", "Excused"],
    ["Лекция", "Дәріс", "Lecture"],
    ["Практика", "Практика", "Practice"],
    ["Лабораторная", "Зертханалық", "Lab"],
    ["Обучается", "Оқиды", "Studying"],
    ["Академ. отпуск", "Академ. демалыс", "Academic leave"],
    ["Отчислен", "Оқудан шығарылды", "Expelled"],
    // дисциплины (справочник)
    ["Базы данных", "Деректер қоры", "Databases"],
    ["Математический анализ", "Математикалық талдау", "Calculus"],
    ["Программирование на Python", "Python тілінде бағдарламалау", "Python programming"],
    ["Английский язык", "Ағылшын тілі", "English"],
    ["Компьютерные сети", "Компьютерлік желілер", "Computer networks"],
    // дашборд
    ["Студентов", "Студенттер саны", "Students"],
    ["студентов", "студент", "students"],
    ["Критический риск", "Критикалық тәуекел", "Critical risk"],
    ["сработало правило П1 или П2", "П1 немесе П2 ережесі іске қосылды", "rule R1 or R2 triggered"],
    ["Высокий / средний", "Жоғары / орташа", "High / medium"],
    ["зона внимания тьютора", "тьютордың назар аймағы", "tutor's attention zone"],
    ["Открытые оповещения", "Ашық ескертулер", "Open alerts"],
    ["Уведомлений отправлено", "Жіберілген хабарламалар", "Notifications sent"],
    ["кураторам и студентам", "кураторлар мен студенттерге", "to curators and students"],
    ["Динамика среднего индекса риска", "Орташа тәуекел индексінің динамикасы", "Average risk index over time"],
    ["по датам расчёта", "есептеу күндері бойынша", "by calculation date"],
    ["Распределение по уровням", "Деңгейлер бойынша бөлінуі", "Distribution by level"],
    ["Активные правила", "Белсенді ережелер", "Active rules"],
    ["Риск по группам", "Топтар бойынша тәуекел", "Risk by group"],
    ["Топ риска", "Тәуекел топ-тізімі", "Top risk"],
    ["все студенты →", "барлық студенттер →", "all students →"],
    ["Нет данных — нажмите «Пересчитать риск»", "Дерек жоқ — «Тәуекелді қайта есептеу» батырмасын басыңыз", "No data — click “Recalculate risk”"],
    // студенты
    ["ФИО или e-mail…", "Аты-жөні немесе e-mail…", "Name or e-mail…"],
    ["Все группы", "Барлық топтар", "All groups"],
    ["Любой уровень", "Кез келген деңгей", "Any level"],
    ["Сортировка: риск", "Сұрыптау: тәуекел", "Sort: risk"],
    ["по ФИО", "аты-жөні бойынша", "by name"],
    ["по группе", "топ бойынша", "by group"],
    ["⇩ Excel (CSV)", "⇩ Excel (CSV)", "⇩ Excel (CSV)"],
    ["＋ Добавить студента", "＋ Студент қосу", "＋ Add student"],
    ["Студент", "Студент", "Student"],
    ["Группа", "Топ", "Group"],
    ["Индекс риска", "Тәуекел индексі", "Risk index"],
    ["Уровень", "Деңгей", "Level"],
    ["Пропуски", "Босатулар", "Absences"],
    ["Ср. балл", "Орт. балл", "Avg. grade"],
    ["Серия «2»", "«2» сериясы", "“2” streak"],
    ["Ничего не найдено", "Ештеңе табылмады", "Nothing found"],
    ["Не найдено", "Табылмады", "Not found"],
    ["Студент удалён", "Студент жойылды", "Student deleted"],
    ["Студент добавлен", "Студент қосылды", "Student added"],
    ["Изменения сохранены", "Өзгерістер сақталды", "Changes saved"],
    ["Редактировать студента", "Студентті өңдеу", "Edit student"],
    ["Новый студент", "Жаңа студент", "New student"],
    ["ФИО", "Аты-жөні", "Full name"],
    ["Фамилия Имя", "Тегі Аты", "Surname Name"],
    ["Статус", "Мәртебе", "Status"],
    ["Файл сохранён", "Файл сақталды", "File saved"],
    ["Не удалось выгрузить отчёт", "Есепті жүктеу мүмкін болмады", "Could not export the report"],
    // оповещения
    ["Все", "Барлығы", "All"],
    ["Новые", "Жаңалары", "New"],
    ["Закрытые", "Жабылғандар", "Closed"],
    ["Все правила", "Барлық ережелер", "All rules"],
    ["только актуальные", "тек өзектілері", "only active"],
    ["Взять в работу", "Жұмысқа алу", "Take on"],
    ["Закрыть с мерой", "Шарамен жабу", "Close with action"],
    ["Карточка студента", "Студент карточкасы", "Student card"],
    ["Оповещений нет", "Ескертулер жоқ", "No alerts"],
    ["Оповещение взято в работу", "Ескерту жұмысқа алынды", "Alert taken on"],
    ["Оповещение закрыто", "Ескерту жабылды", "Alert closed"],
    ["Закрыть оповещение", "Ескертуді жабу", "Close alert"],
    ["Принятая мера", "Қабылданған шара", "Action taken"],
    ["Например: проведена беседа, составлен график отработок", "Мысалы: әңгіме өткізілді, пысықтау кестесі жасалды", "E.g.: talked to the student, made a make-up schedule"],
    ["Закрыть", "Жабу", "Close"],
    // журнал
    ["Посещаемость", "Сабаққа қатысу", "Attendance"],
    ["Оценки", "Бағалар", "Grades"],
    ["Новое занятие и отметки посещаемости", "Жаңа сабақ және қатысу белгілері", "New class and attendance marks"],
    ["Все присутствуют", "Барлығы қатысты", "Everyone present"],
    ["Сохранить занятие и пересчитать риск", "Сабақты сақтап, тәуекелді қайта есептеу", "Save class and recalculate risk"],
    ["Последние занятия", "Соңғы сабақтар", "Recent classes"],
    ["Дата", "Күні", "Date"],
    ["Дисциплина", "Пән", "Subject"],
    ["Вид", "Түрі", "Type"],
    ["Отмечено", "Белгіленді", "Marked"],
    ["Удалить занятие вместе с отметками?", "Сабақты белгілерімен бірге жою керек пе?", "Delete the class with its marks?"],
    ["Занятие удалено", "Сабақ жойылды", "Class deleted"],
    ["Выставить оценку", "Баға қою", "Enter a grade"],
    ["Комментарий (необязательно)", "Түсініктеме (міндетті емес)", "Comment (optional)"],
    ["Комментарий", "Түсініктеме", "Comment"],
    ["Сохранить", "Сақтау", "Save"],
    ["Последние оценки", "Соңғы бағалар", "Recent grades"],
    ["Все оценки", "Барлық бағалар", "All grades"],
    ["Только «2»", "Тек «2»", "Only “2”"],
    ["Только «5»", "Тек «5»", "Only “5”"],
    ["Оценка", "Баға", "Grade"],
    ["Удалить оценку?", "Бағаны жою керек пе?", "Delete the grade?"],
    ["Оценка удалена", "Баға жойылды", "Grade deleted"],
    ["Оценка сохранена, риск пересчитан", "Баға сақталды, тәуекел қайта есептелді", "Grade saved, risk recalculated"],
    ["Оценка сохранена", "Баға сақталды", "Grade saved"],
    ["Сработало правило — уведомления отправлены", "Ереже іске қосылды — хабарламалар жіберілді", "Rule triggered — notifications sent"],
    ["Сработало правило", "Ереже іске қосылды", "Rule triggered"],
    // уведомления
    ["Кураторам", "Кураторларға", "To curators"],
    ["Студентам", "Студенттерге", "To students"],
    ["Письма формируются автоматически при срабатывании правила (по одному на эпизод)", "Хаттар ереже іске қосылғанда автоматты түрде жасалады (әр эпизодқа біреуден)", "Emails are generated automatically when a rule fires (one per episode)"],
    ["Выберите письмо", "Хатты таңдаңыз", "Select an email"],
    ["Писем нет", "Хаттар жоқ", "No emails"],
    // группы
    ["Средний риск", "Орташа тәуекел", "Average risk"],
    ["Критич.", "Критик.", "Critical"],
    ["Открыть список →", "Тізімді ашу →", "Open list →"],
    ["Новая группа", "Жаңа топ", "New group"],
    ["Название", "Атауы", "Name"],
    ["Курс", "Курс", "Year"],
    ["Создать группу", "Топ құру", "Create group"],
    ["Группа создана", "Топ құрылды", "Group created"],
    // настройки
    ["Правила срабатывания", "Іске қосылу ережелері", "Trigger rules"],
    ["П1: порог доли пропусков", "П1: босату үлесінің шегі", "R1: absence rate threshold"],
    ["П1: минимум проведённых занятий", "П1: өткізілген сабақтардың ең аз саны", "R1: minimum classes held"],
    ["П2: двоек подряд", "П2: қатарынан «2» саны", "R2: 2s in a row"],
    ["Считать уважительные пропуски", "Себепті босатуларды есептеу", "Count excused absences"],
    ["Веса формулы и уровни", "Формула салмақтары мен деңгейлер", "Formula weights and levels"],
    ["Вес посещаемости", "Қатысу салмағы", "Attendance weight"],
    ["Вес серии двоек", "«2» сериясының салмағы", "Fail-streak weight"],
    ["Вес среднего балла", "Орташа балл салмағы", "Average-grade weight"],
    ["Граница уровня «Средний»", "«Орташа» деңгейінің шегі", "“Medium” level threshold"],
    ["Граница уровня «Высокий»", "«Жоғары» деңгейінің шегі", "“High” level threshold"],
    ["Формула индекса риска", "Тәуекел индексінің формуласы", "Risk index formula"],
    ["Вернуть по умолчанию", "Әдепкі мәндерге қайтару", "Reset to defaults"],
    ["Сохранить и пересчитать", "Сақтап, қайта есептеу", "Save and recalculate"],
    ["Сумма весов:", "Салмақтар қосындысы:", "Sum of weights:"],
    ["(должна быть 1,00)", "(1,00 болуы керек)", "(must be 1.00)"],
    // о системе
    ["Назначение", "Мақсаты", "Purpose"],
    ["Повторное уведомление по тому же правилу не отправляется, пока условие не будет снято (эпизод закрыт).", "Шарт жойылмайынша (эпизод жабылмайынша) сол ереже бойынша қайта хабарлама жіберілмейді.", "No repeat notification is sent for the same rule until the condition clears (the episode is closed)."],
    ["Уровни риска", "Тәуекел деңгейлері", "Risk levels"],
    ["сработало П1 или П2 — автоматическое уведомление", "П1 немесе П2 іске қосылды — автоматты хабарлама", "R1 or R2 triggered — automatic notification"],
    ["R ≥ 70 — список внимания тьютора", "R ≥ 70 — тьютордың назар тізімі", "R ≥ 70 — tutor's watch list"],
    ["40 ≤ R < 70 — наблюдение", "40 ≤ R < 70 — бақылау", "40 ≤ R < 70 — monitoring"],
    ["Технологии", "Технологиялар", "Technologies"],
    ["FastAPI · SQLModel (SQLAlchemy) · SQLite · Streamlit · Docker Compose · pytest. Веб-интерфейс — HTML/CSS/JavaScript без фреймворков.", "FastAPI · SQLModel (SQLAlchemy) · SQLite · Streamlit · Docker Compose · pytest. Веб-интерфейс — фреймворксіз HTML/CSS/JavaScript.", "FastAPI · SQLModel (SQLAlchemy) · SQLite · Streamlit · Docker Compose · pytest. Web UI — plain HTML/CSS/JavaScript, no frameworks."],
    ["Роли и доступ", "Рөлдер және қолжетімділік", "Roles and access"],
    ["всё, включая настройки модуля, удаление студентов, пользователей", "барлығы, оның ішінде модуль баптаулары, студенттер мен пайдаланушыларды жою", "everything, including module settings and deleting students and users"],
    ["журнал, оценки, студенты, пересчёт риска, оповещения", "журнал, бағалар, студенттер, тәуекелді қайта есептеу, ескертулер", "gradebook, grades, students, risk recalculation, alerts"],
    ["просмотр данных и работа с оповещениями", "деректерді қарау және ескертулермен жұмыс", "viewing data and handling alerts"],
    ["Вы вошли как:", "Сіз кірдіңіз:", "Signed in as:"],
    ["Горячие клавиши", "Жылдам пернелер", "Keyboard shortcuts"],
    ["— поиск студента ·", "— студентті іздеу ·", "— search student ·"],
    ["— пересчитать риск ·", "— тәуекелді қайта есептеу ·", "— recalculate risk ·"],
    ["— сменить тему ·", "— тақырыпты ауыстыру ·", "— toggle theme ·"],
    ["— закрыть окно", "— терезені жабу", "— close window"],
    // карточка студента
    ["Из чего сложился индекс", "Индекс неден құралды", "How the index is made up"],
    ["История индекса риска", "Тәуекел индексінің тарихы", "Risk index history"],
    ["Посещаемость по дисциплинам", "Пәндер бойынша қатысу", "Attendance by subject"],
    ["Занятий", "Сабақ", "Classes"],
    ["Оценки (новые слева)", "Бағалар (жаңалары сол жақта)", "Grades (newest on the left)"],
    ["Оценок нет", "Бағалар жоқ", "No grades"],
    ["Быстро выставить оценку", "Жылдам баға қою", "Quick grade"],
    ["Оповещений не было", "Ескертулер болған жоқ", "No alerts yet"],
    // модальные окна
    ["Отмена", "Болдырмау", "Cancel"],
    ["Удалить", "Жою", "Delete"],
    ["Подтверждение", "Растау", "Confirmation"],
    // роли: баннер, ограничения, пользователи
    ["Режим администратора", "Әкімші режимі", "Administrator mode"],
    ["Доступно всё: настройки правил П1/П2 и весов формулы, пользователи системы, создание групп, удаление студентов.", "Барлығы қолжетімді: П1/П2 ережелері мен формула салмақтарының баптаулары, жүйе пайдаланушылары, топ құру, студентті жою.", "Everything is available: R1/R2 rule and formula-weight settings, system users, creating groups, deleting students."],
    ["Режим тьютора", "Тьютор режимі", "Tutor mode"],
    ["Ведение журнала посещаемости и оценок, добавление и редактирование студентов, пересчёт риска, работа с оповещениями. Настройки модуля и удаление студентов — только у администратора.", "Қатысу мен бағалар журналын жүргізу, студент қосу және өңдеу, тәуекелді қайта есептеу, ескертулермен жұмыс. Модуль баптаулары мен студентті жою — тек әкімшіде.", "Keeping the attendance and grade journal, adding and editing students, recalculating risk, handling alerts. Module settings and deleting students are for the administrator only."],
    ["Режим куратора", "Куратор режимі", "Curator mode"],
    ["Просмотр индекса риска и работа с оповещениями. Журнал, студенты и настройки доступны только для чтения.", "Тәуекел индексін қарау және ескертулермен жұмыс. Журнал, студенттер және баптаулар тек оқуға қолжетімді.", "Viewing the risk index and handling alerts. The journal, students and settings are read-only."],
    ["Куратор просматривает список. Добавлять, изменять и удалять студентов могут тьютор и администратор.", "Куратор тізімді тек қарайды. Студент қосу, өзгерту және жою — тьютор мен әкімшіде.", "The curator can only view the list. Tutors and administrators add, edit and delete students."],
    ["Журнал доступен куратору только для чтения. Занятия и оценки вносят тьютор и администратор.", "Журнал куратор үшін тек оқуға қолжетімді. Сабақтар мен бағаларды тьютор мен әкімші енгізеді.", "The journal is read-only for curators. Tutors and administrators enter classes and grades."],
    ["Создавать группы может только администратор.", "Топты тек әкімші құра алады.", "Only the administrator can create groups."],
    ["Настройки модуля меняет только администратор. Вы видите текущие значения.", "Модуль баптауларын тек әкімші өзгертеді. Сіз ағымдағы мәндерді көріп тұрсыз.", "Only the administrator changes module settings. You see the current values."],
    ["Раздел доступен только администратору (сервер отвечает 403).", "Бөлім тек әкімшіге қолжетімді (сервер 403 қайтарады).", "This section is for the administrator only (the server returns 403)."],
    ["Пользователи", "Пайдаланушылар", "Users"],
    ["Пользователи системы", "Жүйе пайдаланушылары", "System users"],
    ["Роль", "Рөл", "Role"],
    ["Активен", "Белсенді", "Active"],
    ["Отключён", "Өшірілген", "Disabled"],
    ["Новый пользователь", "Жаңа пайдаланушы", "New user"],
    ["не короче 8 символов, буквы и цифры", "кемінде 8 таңба, әріптер мен сандар", "at least 8 characters, letters and digits"],
    ["Создать пользователя", "Пайдаланушы құру", "Create user"],
    ["Пользователь создан", "Пайдаланушы құрылды", "User created"],
    ["Права ролей", "Рөлдердің құқықтары", "Role permissions"],
    ["Действие", "Әрекет", "Action"],
    ["Просмотр риска, студентов, журнала", "Тәуекелді, студенттерді, журналды қарау", "View risk, students, journal"],
    ["Оповещения: взять в работу, закрыть", "Ескертулер: жұмысқа алу, жабу", "Alerts: take on, close"],
    ["Журнал: занятия и оценки", "Журнал: сабақтар мен бағалар", "Journal: classes and grades"],
    ["Добавить / изменить студента", "Студент қосу / өзгерту", "Add / edit student"],
    ["Пересчитать риск", "Тәуекелді қайта есептеу", "Recalculate risk"],
    ["Удалить студента", "Студентті жою", "Delete student"],
    ["Настройки модуля (П1, П2, веса)", "Модуль баптаулары (П1, П2, салмақтар)", "Module settings (R1, R2, weights)"],
    ["Группы и пользователи", "Топтар мен пайдаланушылар", "Groups and users"],
    ["не короче 8 символов", "кемінде 8 таңба", "at least 8 characters"],
    ["должен содержать буквы и цифры", "әріптер мен сандар болуы керек", "must contain letters and digits"],
    ["не должен содержать логин", "логинді қамтымауы керек", "must not contain the username"],
    ["слишком распространённый пароль", "тым кең таралған құпиясөз", "too common a password"],
    ["Такой логин уже есть", "Мұндай логин бар", "This username already exists"],
    // сообщения API
    ["Неверный логин или пароль", "Логин немесе құпиясөз қате", "Wrong username or password"],
    ["Требуется вход в систему", "Жүйеге кіру қажет", "Sign-in required"],
    ["401: требуется вход", "401: кіру қажет", "401: sign-in required"],
    ["Недостаточно прав для этого действия", "Бұл әрекетке құқық жеткіліксіз", "Not enough rights for this action"],
    ["Некорректный JSON в теле запроса", "Сұрау денесіндегі JSON қате", "Malformed JSON in request body"],
    ["Внутренняя ошибка сервера", "Сервердің ішкі қатесі", "Internal server error"],
    ["Студент не найден", "Студент табылмады", "Student not found"],
    ["Группа не найдена", "Топ табылмады", "Group not found"],
    ["Дисциплина не найдена", "Пән табылмады", "Subject not found"],
    ["Занятие не найдено", "Сабақ табылмады", "Class not found"],
    ["Куратор не найден", "Куратор табылмады", "Curator not found"],
    ["Оповещение не найдено", "Ескерту табылмады", "Alert not found"],
    ["Оценка не найдена", "Баға табылмады", "Grade not found"],
    ["Группа или дисциплина не найдена", "Топ немесе пән табылмады", "Group or subject not found"],
    ["Студент или дисциплина не найдены", "Студент немесе пән табылмады", "Student or subject not found"],
    ["Не найдено (демо-версия)", "Табылмады (демо-нұсқа)", "Not found (demo)"],
    ["Студент с таким e-mail уже есть", "Мұндай e-mail-і бар студент бар", "A student with this e-mail already exists"],
    ["Сумма весов должна быть равна 1", "Салмақтар қосындысы 1-ге тең болуы керек", "Weights must sum to 1"],
    ["Граница «Средний» должна быть меньше границы «Высокий»", "«Орташа» шегі «Жоғары» шегінен кіші болуы керек", "The “Medium” threshold must be below the “High” threshold"],
    ["Чтобы закрыть оповещение, опишите принятую меру", "Ескертуді жабу үшін қабылданған шараны сипаттаңыз", "Describe the action taken to close the alert"],
    ["В отметках есть студент не из этой группы", "Белгілерде басқа топтың студенті бар", "The marks include a student from another group"],
  ];

  /* шаблоны с числами и данными: ru-регэксп → функции для kk / en */
  const PATTERNS = [
    [/^Последний расчёт: (.+)$/, (m) => `Соңғы есептеу: ${m[1]}`, (m) => `Last calculation: ${m[1]}`],
    [/^(\d+) группы под наблюдением$/, (m) => `${m[1]} топ бақылауда`, (m) => `${m[1]} groups monitored`],
    [/^из них новых: (\d+)$/, (m) => `оның ішінде жаңасы: ${m[1]}`, (m) => `of them new: ${m[1]}`],
    [/^ср\. (.+)$/, (m) => `орт. ${m[1]}`, (m) => `avg ${m[1]}`],
    [/^(.+) · пропуски (\S+) · ср\. балл (.+)$/, (m) => `${m[1]} · босату ${m[2]} · орт. балл ${m[3]}`, (m) => `${m[1]} · absences ${m[2]} · avg grade ${m[3]}`],
    [/^🔒 (.+)$/s, (m) => `🔒 ${tr(m[1])}`, (m) => `🔒 ${tr(m[1])}`],
    [/^Моя группа: (.+)$/, (m) => `Менің тобым: ${m[1]}`, (m) => `My group: ${m[1]}`],
    [/^Слабый пароль: (.+)$/, (m) => `Әлсіз құпиясөз: ${m[1].split("; ").map(tr).join("; ")}`, (m) => `Weak password: ${m[1].split("; ").map(tr).join("; ")}`],
    [/^Найдено: (\d+)$/, (m) => `Табылды: ${m[1]}`, (m) => `Found: ${m[1]}`],
    [/^Все \((\d+)\)$/, (m) => `Барлығы (${m[1]})`, (m) => `All (${m[1]})`],
    [/^(\d+) курс$/, (m) => `${m[1]}-курс`, (m) => `Year ${m[1]}`],
    [/^условие снято (.+)$/, (m) => `шарт жойылды ${m[1]}`, (m) => `condition cleared ${m[1]}`],
    [/^Причина: (.+)\. Индекс риска на момент срабатывания:\s*$/, (m) => `Себебі: ${detail(m[1], "kk")}. Іске қосылған сәттегі тәуекел индексі:`, (m) => `Reason: ${detail(m[1], "en")}. Risk index at trigger time:`],
    [/^\. Уведомлений: (\d+)\.$/, (m) => `. Хабарламалар: ${m[1]}.`, (m) => `. Notifications: ${m[1]}.`],
    [/^Принятая мера: (.*)$/s, (m) => `Қабылданған шара: ${m[1]}`, (m) => `Action taken: ${m[1]}`],
    [/^Кому: (.+) · канал: (\S+) · отправлено: (.+)$/, (m) => `Кімге: ${m[1]} · арна: ${m[2]} · жіберілді: ${m[3]}`, (m) => `To: ${m[1]} · channel: ${m[2]} · sent: ${m[3]}`],
    [/^Посещаемость \(пропуски (.+)\)$/, (m) => `Қатысу (босату ${m[1]})`, (m) => `Attendance (absences ${m[1]})`],
    [/^Серия «2» подряд: (.+)$/, (m) => `Қатарынан «2» сериясы: ${m[1]}`, (m) => `“2” streak: ${m[1]}`],
    [/^Средний балл: (.+)$/, (m) => `Орташа балл: ${m[1]}`, (m) => `Average grade: ${m[1]}`],
    [/^Базовый индекс: (\d+)(?: → поднят до (\d+) из-за сработавшего правила)?\. Проведено занятий: (\d+), пропущено: (\d+)\.$/,
      (m) => `Базалық индекс: ${m[1]}${m[2] ? ` → іске қосылған ереже салдарынан ${m[2]}-ге дейін көтерілді` : ""}. Өткізілген сабақтар: ${m[3]}, босатылғаны: ${m[4]}.`,
      (m) => `Base index: ${m[1]}${m[2] ? ` → raised to ${m[2]} because a rule fired` : ""}. Classes held: ${m[3]}, missed: ${m[4]}.`],
    [/^A — доля пропусков, S — серия «2» подряд, M — средний балл\. При срабатывании П1 или П2: R = max\(R, (\d+)\), уровень «Критический»\.$/,
      (m) => `A — босату үлесі, S — қатарынан «2» сериясы, M — орташа балл. П1 немесе П2 іске қосылса: R = max(R, ${m[1]}), деңгей «Критикалық».`,
      (m) => `A — absence rate, S — streak of 2s in a row, M — average grade. If R1 or R2 fires: R = max(R, ${m[1]}), level “Critical”.`],
    [/^Настройки сохранены\. Пересчитано (\d+) студентов, новых оповещений: (\d+)$/, (m) => `Баптаулар сақталды. ${m[1]} студент қайта есептелді, жаңа ескертулер: ${m[2]}`, (m) => `Settings saved. Recalculated ${m[1]} students, new alerts: ${m[2]}`],
    [/^Пересчитано: (\d+) студентов\. Критический: (\d+)\. Новых оповещений: (\d+)$/, (m) => `Қайта есептелді: ${m[1]} студент. Критикалық: ${m[2]}. Жаңа ескертулер: ${m[3]}`, (m) => `Recalculated: ${m[1]} students. Critical: ${m[2]}. New alerts: ${m[3]}`],
    [/^Занятие сохранено\. Новых оповещений:\s*$/, () => "Сабақ сақталды. Жаңа ескертулер:", () => "Class saved. New alerts:"],
    [/^, писем: (\d+)$/, (m) => `, хаттар: ${m[1]}`, (m) => `, emails: ${m[1]}`],
    [/^Оценка сохранена\.$/, () => "Баға сақталды.", () => "Grade saved."],
    [/^— отправлено писем: (\d+)$/, (m) => `— жіберілген хаттар: ${m[1]}`, (m) => `— emails sent: ${m[1]}`],
    [/^Ошибка загрузки: (.+)$/, (m) => `Жүктеу қатесі: ${tr(m[1])}`, (m) => `Loading error: ${tr(m[1])}`],
    [/^(\d{3}): (.+)$/, (m) => `${m[1]}: ${tr(m[2])}`, (m) => `${m[1]}: ${tr(m[2])}`],
    [/^Удалить студента$/, () => "Студентті жою:", () => "Delete student"],
    [/^\? Будут удалены его оценки, посещаемость и история риска\.$/, () => "? Оның бағалары, қатысуы және тәуекел тарихы жойылады.", () => "? Their grades, attendance and risk history will be deleted."],
    [/^Группа с id=(\d+) не найдена$/, (m) => `id=${m[1]} топ табылмады`, (m) => `Group id=${m[1]} not found`],
    [/^Студент с id=(\d+) не найден$/, (m) => `id=${m[1]} студент табылмады`, (m) => `Student id=${m[1]} not found`],
  ];

  // причины срабатывания из API: «пропущено 5 из 12 занятий (42%)», «последние 3 оценки подряд — «2»»
  function detail(s, l) {
    if (l === "ru") return s;
    return s
      .replace(/пропущено (\d+) из (\d+) занятий \((\d+%)\)/g, (_, a, b, c) => (l === "kk" ? `${b} сабақтың ${a} босатылды (${c})` : `missed ${a} of ${b} classes (${c})`))
      .replace(/последние (\d+) оценки подряд — «2»/g, (_, a) => (l === "kk" ? `соңғы ${a} баға қатарынан — «2»` : `last ${a} grades in a row are “2”`));
  }

  // абзацы со смешанной разметкой переводятся целиком: <p data-i18n-html="key">
  const HTML = {
    about_purpose: {
      kk: "Тьютор АЖО-ның аналитика модулі әр студент үшін сабаққа қатысу мен ағымдағы бағалар бойынша <b>оқудан шығарылу тәуекелінің индексін</b> (0–100) есептейді. Егер студент <b>сабақтардың 30%-дан астамын</b> босатса немесе <b>қатарынан үш «2»</b> алса, жүйе <b>топ кураторына және студенттің өзіне</b> автоматты түрде хабарлама жібереді.",
      en: "The analytics module of the Tutor Workstation calculates a <b>dropout risk index</b> (0–100) for every student from attendance and current grades. If a student misses <b>more than 30% of classes</b> or gets <b>three 2s in a row</b>, the system automatically notifies <b>the group curator and the student</b>.",
    },
  };

  const DICT = new Map(ROWS.map(([ru, kk, en]) => [ru, { kk, en }]));
  // фразы для подстановки внутри составных строк («П1 · Пропущено более 30% занятий», «Критический: 5»)
  const CYR = "А-Яа-яЁёӘәҒғҚқҢңӨөҰұҮүҺһІі";
  const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const PHRASES = ROWS.filter(([ru]) => ru.length > 2).sort((a, b) => b[0].length - a[0].length);
  const PHRASE_RE = new RegExp(`(?<![${CYR}])(${PHRASES.map(([ru]) => esc(ru)).join("|")})(?![${CYR}])`, "g");
  const ABBR = { kk: { "П1": "П1", "П2": "П2" }, en: { "П1": "R1", "П2": "R2" } };

  function tr(src) {
    if (lang === "ru" || !src || !/[А-Яа-яЁё]/.test(src)) return src;
    const lead = src.match(/^\s*/)[0], trail = src.match(/\s*$/)[0];
    const core = src.trim();
    const hit = DICT.get(core);
    if (hit) return lead + hit[lang] + trail;
    for (const [re, kk, en] of PATTERNS) {
      const m = core.match(re);
      if (m && kk) return lead + (lang === "kk" ? kk(m) : en(m)) + trail;
    }
    let out = detail(core, lang).replace(PHRASE_RE, (p) => DICT.get(p)[lang]);
    out = out.replace(/(?<![А-Яа-яЁё])П([12])(?![0-9])/g, (p) => ABBR[lang][p]);
    return lead + out + trail;
  }

  /* ------------------------------------------------------------ перевод DOM */
  const ATTRS = ["placeholder", "title", "aria-label"];
  const origText = new WeakMap(); // Text → { o: оригинал, t: последний перевод }
  const origAttr = new WeakMap(); // Element → { attr: { o, t } }
  const SKIP = "script,style,textarea,.no-i18n,.lang-switch,[data-i18n-html]";
  const origHtml = new WeakMap();
  function doHtml(el) {
    const key = el.getAttribute("data-i18n-html");
    if (!origHtml.has(el)) origHtml.set(el, el.innerHTML);
    const next = lang === "ru" || !HTML[key] ? origHtml.get(el) : HTML[key][lang];
    if (el.innerHTML !== next) el.innerHTML = next;
  }
  let busy = false;

  function doText(node) {
    const p = node.parentElement;
    if (!p || p.closest(SKIP)) return;
    let rec = origText.get(node);
    if (!rec || node.data !== rec.t) { rec = { o: node.data, t: node.data }; origText.set(node, rec); }
    const next = tr(rec.o);
    if (node.data !== next) node.data = next;
    rec.t = next;
  }
  function doAttrs(el) {
    if (el.closest(SKIP)) return;
    let recs = origAttr.get(el);
    if (!recs) { recs = {}; origAttr.set(el, recs); }
    for (const a of ATTRS) {
      if (!el.hasAttribute(a)) continue;
      const cur = el.getAttribute(a);
      let r = recs[a];
      if (!r || cur !== r.t) r = recs[a] = { o: cur, t: cur };
      const next = tr(r.o);
      if (cur !== next) el.setAttribute(a, next);
      r.t = next;
    }
  }
  function walk(root) {
    if (root.nodeType === 3) return doText(root);
    if (root.nodeType !== 1) return;
    if (root.matches("[data-i18n-html]")) doHtml(root);
    root.querySelectorAll("[data-i18n-html]").forEach(doHtml);
    doAttrs(root);
    const tw = document.createTreeWalker(root, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
    for (let n = tw.nextNode(); n; n = tw.nextNode()) (n.nodeType === 3 ? doText(n) : doAttrs(n));
  }
  function translateAll() {
    busy = true;
    try {
      walk(document.body);
      if (!origTitle) origTitle = document.title;
      document.title = tr(origTitle);
      document.documentElement.lang = LANGS[lang].html;
      document.querySelectorAll(".lang-switch button").forEach((b) => b.classList.toggle("on", b.dataset.lang === lang));
    } finally { obs.takeRecords(); busy = false; }
  }
  let origTitle = "";

  const obs = new MutationObserver((list) => {
    if (busy) return;
    busy = true;
    try {
      for (const m of list) {
        if (m.type === "childList") m.addedNodes.forEach(walk);
        else if (m.type === "characterData") doText(m.target);
        else if (m.type === "attributes") doAttrs(m.target);
      }
    } finally { obs.takeRecords(); busy = false; }
  });

  /* ------------------------------------------------------------ переключатель */
  function switcher() {
    const box = document.createElement("div");
    box.className = "lang-switch";
    box.setAttribute("role", "group");
    box.innerHTML = Object.entries(LANGS).map(([k, v]) => `<button type="button" data-lang="${k}" class="${k === lang ? "on" : ""}" aria-pressed="${k === lang}">${v.label}</button>`).join("");
    box.addEventListener("click", (e) => { const b = e.target.closest("button[data-lang]"); if (b) setLang(b.dataset.lang); });
    return box;
  }
  function setLang(l) {
    if (!LANGS[l] || l === lang) return;
    lang = l;
    localStorage.setItem("lang", l);
    document.querySelectorAll(".lang-switch button").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.lang === l)));
    translateAll();
    // даты и графики форматируются в app.js — перерисуем текущую страницу
    if (typeof window.route === "function" && localStorage.getItem("token")) window.route();
  }

  // даты: для kk формат собираем сами — в части сборок Chromium нет казахских названий месяцев (ICU)
  const KK_MON = ["қаң.", "ақп.", "нау.", "сәу.", "мам.", "мау.", "шіл.", "там.", "қыр.", "қаз.", "қар.", "жел."];
  const p2 = (n) => String(n).padStart(2, "0");
  const OPTS = { date: { day: "2-digit", month: "short", year: "numeric" }, dt: { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" }, dm: { day: "2-digit", month: "2-digit" } };
  function fmt(value, kind = "date") {
    if (!value) return "—";
    const d = new Date(value);
    if (lang !== "kk") return kind === "dt" ? d.toLocaleString(LANGS[lang].locale, OPTS.dt) : d.toLocaleDateString(LANGS[lang].locale, OPTS[kind]);
    if (kind === "dm") return `${p2(d.getDate())}.${p2(d.getMonth() + 1)}`;
    const base = `${p2(d.getDate())} ${KK_MON[d.getMonth()]}`;
    return kind === "dt" ? `${base}, ${p2(d.getHours())}:${p2(d.getMinutes())}` : `${base} ${d.getFullYear()}`;
  }

  window.I18N = { fmt, tr, setLang, get lang() { return lang; }, get locale() { return LANGS[lang].locale; } };

  function init() {
    const actions = document.querySelector(".topbar-actions");
    if (actions) actions.prepend(switcher());
    const card = document.querySelector(".login-card");
    if (card) { const s = switcher(); s.classList.add("login-lang"); card.prepend(s); }
    translateAll();
    obs.observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ATTRS });
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
