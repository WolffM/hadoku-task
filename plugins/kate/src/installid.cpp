#include "installid.h"

#include "logging.h"

#include <QDir>
#include <QFile>
#include <QRegularExpression>
#include <QtGlobal>

#include <optional>

namespace
{
std::optional<QByteArray> s_cached;

QByteArray readId()
{
    QString base = qEnvironmentVariable("XDG_CONFIG_HOME");
    if (base.isEmpty())
        base = QDir::homePath() + QStringLiteral("/.config");
    QFile file(base + QStringLiteral("/hadoku/install-id"));
    if (!file.exists())
        return {};
    if (!file.open(QIODevice::ReadOnly)) {
        // One that exists but cannot be read is worth saying once.
        qCWarning(HadokuTask) << "install-id: cannot read" << file.fileName() << file.errorString();
        return {};
    }
    const QByteArray found = file.readAll().trimmed();
    static const QRegularExpression valid(QStringLiteral("^[0-9a-f]{32}$"));
    return valid.match(QString::fromLatin1(found)).hasMatch() ? found : QByteArray();
}
}

namespace HadokuInstall
{
QByteArray id()
{
    if (!s_cached)
        s_cached = readId();
    return *s_cached;
}

void resetForTests()
{
    s_cached.reset();
}
}
