// The installation id the plugin sends as X-Hadoku-Install beside X-User-Key,
// read from $XDG_CONFIG_HOME/hadoku/install-id. Run: ctest --test-dir build

#include "installid.h"
#include "taskapiclient.h"

#include <QDir>
#include <QFile>
#include <QHostAddress>
#include <QTcpServer>
#include <QTcpSocket>
#include <QTemporaryDir>
#include <QTest>

namespace
{
const QByteArray ID = "0123456789abcdef0123456789abcdef";
}

class InstallIdTest : public QObject
{
    Q_OBJECT

    QTemporaryDir m_config;

    // Point the lookup at a fresh config home holding `content` (none when null).
    void machine(const QByteArray &content, bool writeFile = true)
    {
        QDir(m_config.path()).removeRecursively();
        QDir().mkpath(m_config.path());
        qputenv("XDG_CONFIG_HOME", m_config.path().toUtf8());
        HadokuInstall::resetForTests();
        if (!writeFile)
            return;
        QDir(m_config.path()).mkpath(QStringLiteral("hadoku"));
        QFile file(m_config.path() + QStringLiteral("/hadoku/install-id"));
        QVERIFY(file.open(QIODevice::WriteOnly));
        file.write(content);
    }

    // The raw header block of the one request `send` makes to a loopback server.
    QByteArray capture(const QString &key)
    {
        QTcpServer server;
        if (!server.listen(QHostAddress::LocalHost))
            return {};
        QByteArray head;
        connect(&server, &QTcpServer::newConnection, &server, [&]() {
            QTcpSocket *socket = server.nextPendingConnection();
            connect(socket, &QTcpSocket::readyRead, socket, [&head, socket]() {
                head += socket->readAll();
                if (head.contains("\r\n\r\n"))
                    socket->write("HTTP/1.1 200 OK\r\nContent-Type: application/json\r\n"
                                  "Content-Length: 2\r\nConnection: close\r\n\r\n{}");
            });
        });
        TaskApiClient client;
        client.setBaseUrl(QStringLiteral("http://127.0.0.1:%1/task/api").arg(server.serverPort()));
        client.setCredential(key);
        client.fetchBoards();
        if (!QTest::qWaitFor([&]() { return head.contains("\r\n\r\n"); }, 5000))
            return {};
        return head.toLower();
    }

private Q_SLOTS:
    void initTestCase()
    {
        QVERIFY(m_config.isValid());
    }

    void readsTheIdOnce()
    {
        machine(ID + "\n");
        QCOMPARE(HadokuInstall::id(), ID);
        // Once per process: a later change to the file is not seen.
        QFile file(m_config.path() + QStringLiteral("/hadoku/install-id"));
        QVERIFY(file.open(QIODevice::WriteOnly));
        file.write(QByteArray(32, 'f'));
        file.close();
        QCOMPARE(HadokuInstall::id(), ID);
    }

    void nothingWithoutAValidId_data()
    {
        QTest::addColumn<QByteArray>("content");
        QTest::addColumn<bool>("writeFile");
        QTest::newRow("no file") << QByteArray() << false;
        QTest::newRow("empty") << QByteArray() << true;
        QTest::newRow("not an id") << QByteArray("not-an-id") << true;
        QTest::newRow("uppercase hex") << ID.toUpper() << true;
        QTest::newRow("31 characters") << ID.left(31) << true;
    }

    void nothingWithoutAValidId()
    {
        QFETCH(QByteArray, content);
        QFETCH(bool, writeFile);
        machine(content, writeFile);
        QVERIFY(HadokuInstall::id().isEmpty());
        // The id is dev-vault's to create, never the plugin's.
        if (!writeFile)
            QVERIFY(!QDir(m_config.path() + QStringLiteral("/hadoku")).exists());
    }

    void aRealRequestCarriesBothHeaders()
    {
        machine(ID);
        const QByteArray head = capture(QStringLiteral("kate-key"));
        QVERIFY2(head.contains("x-user-key: kate-key\r\n"), head.constData());
        const QByteArray install = "x-hadoku-install: " + ID + "\r\n";
        QVERIFY2(head.contains(install), head.constData());
    }

    void noKeyNoId()
    {
        machine(ID);
        const QByteArray head = capture(QString());
        QVERIFY2(head.startsWith("get /task/api/boards"), head.constData());
        QVERIFY(!head.contains("x-user-key"));
        QVERIFY(!head.contains("x-hadoku-install"));
    }
};

QTEST_GUILESS_MAIN(InstallIdTest)

#include "installidtest.moc"
