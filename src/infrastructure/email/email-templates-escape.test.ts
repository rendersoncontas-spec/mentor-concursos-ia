import assert from "node:assert/strict"
import { describe, it } from "node:test"

import {
  escapeEmailHtml,
  getImportCompletedEmailTemplate,
  getStudyReminderEmailTemplate,
  getTestEmailTemplate,
  getWelcomeEmailTemplate,
} from "./email.templates"

/** A3 — dado do usuário não vira HTML dentro do e-mail. */
const APP_URL = "https://app.exemplo.com"
const EVIL_NAME = '<a href="https://evil.example">clique</a><script>alert(1)</script>'

describe("A3 — escape nos templates de e-mail", () => {
  it("escapeEmailHtml neutraliza marcação e aspas", () => {
    assert.equal(
      escapeEmailHtml('<b a="1">&\'</b>'),
      "&lt;b a=&quot;1&quot;&gt;&amp;&#39;&lt;/b&gt;",
    )
  })

  it("nome com HTML sai escapado no boas-vindas e no teste", () => {
    const welcome = getWelcomeEmailTemplate({ name: EVIL_NAME, appUrl: APP_URL })
    assert.equal(welcome.html.includes(EVIL_NAME), false)
    assert.ok(welcome.html.includes("&lt;a href=&quot;https://evil.example&quot;&gt;"))
    const test = getTestEmailTemplate({ name: EVIL_NAME, email: "a@exemplo.com", appUrl: APP_URL })
    assert.equal(test.html.includes("<script>alert(1)</script>"), false)
  })

  it("plataforma e disciplina com HTML saem escapadas; assunto sem CRLF", () => {
    const imported = getImportCompletedEmailTemplate({
      name: "Maria",
      appUrl: APP_URL,
      stats: {
        platformName: "<img src=x onerror=alert(1)>",
        processedCount: 1,
        importedCount: 1,
        existingCount: 0,
        errorCount: 0,
      },
    })
    assert.equal(imported.html.includes("<img src=x"), false)

    const reminder = getStudyReminderEmailTemplate({
      name: "Maria",
      appUrl: APP_URL,
      details: {
        reason: "inactive_discipline",
        disciplineName: "Penal\r\nBcc: vitima@exemplo.com <b>x</b>",
        daysInactive: 3,
      },
    })
    assert.equal(/[\r\n]/.test(reminder.subject), false)
    assert.equal(reminder.html.includes("<b>x</b>"), false)
    assert.ok(reminder.html.includes("&lt;b&gt;x&lt;/b&gt;"))
  })
})
