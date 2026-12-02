WAYNE ARCHIVE — обновление уведомлений

Файл script.js подключает коллекцию PocketBase notifications:
- загрузка уведомлений текущего пользователя после авторизации;
- создание уведомлений в PocketBase;
- отметка прочитанного на сервере;
- удаление прочитанных уведомлений;
- обновление списка каждые 30 секунд.

Установка:
1. Распакуйте архив.
2. Замените script.js в корне GitHub-репозитория.
3. Commit в ветку main и дождитесь Deploy.

Важно:
- Ожидаемые поля notifications: recipient (relation users), title (text), message (text), read (bool), type (text), link (text), createdBy (relation users).
- В этой версии создаются уведомления для текущего пользователя. Чтобы уведомлять других участников, потребуется отдельная логика выбора получателей и безопасные правила Create.
- Правило Create сейчас стоит ограничить: @request.auth.id != "" && @request.body.recipient = @request.auth.id && @request.body.createdBy = @request.auth.id
- List/View: @request.auth.id != "" && recipient = @request.auth.id
- Update/Delete: @request.auth.id != "" && recipient = @request.auth.id
