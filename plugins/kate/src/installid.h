#pragma once

#include <QByteArray>

/**
 * This machine's hadoku installation id, sent as `X-Hadoku-Install` beside
 * `X-User-Key` on every keyed request to the edge.
 *
 * The edge pages the operator when a key is used from a network it has not
 * seen for that identity, unless the request carries an installation id it
 * already knows. dev-vault creates the id at `$XDG_CONFIG_HOME/hadoku/install-id`
 * (default `~/.config/hadoku/install-id`); this only reads it, once per process.
 * No file, or one that is not 32 lowercase hex characters, gives an empty id
 * and nothing extra is sent.
 *
 * Mirrors hadoku_site's packages/logger/src/install-id.ts.
 */
namespace HadokuInstall
{
// The id, or empty. Read on first use and cached.
QByteArray id();

// Tests only: forget the id read so far.
void resetForTests();
}
