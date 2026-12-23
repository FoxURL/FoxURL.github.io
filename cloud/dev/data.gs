// Bind this script to the response spreadsheet. Enable the Gmail API advanced service,
// deploy this project as a web app (execute as you; access for anyone), then run setupMyDataBreachMonitor().
const MYDATA_FORM_ID = '1FAIpQLSfvPJZVX6lVYAYH_DMT7ozSQw63Dimje3a41QI-O1TOmzzgNg';
const MYDATA_EMAIL_ITEM_ID = '102183519';
const MYDATA_SENDER_EMAIL = 'FoxURL.au+mydataalerts@gmail.com';
const MYDATA_SENDER_NAME = 'FoxURL My Data Alerts';
const MYDATA_SUBSCRIPTIONS_SHEET = 'My Data Subscriptions';
const MYDATA_HISTORY_SHEET = 'My Data Breach History';
const MYDATA_SPREADSHEET_PROPERTY = 'MYDATA_MONITOR_SPREADSHEET_ID';
const MYDATA_MAX_CHECKS_PER_RUN = 3;
const MYDATA_API_URL = 'https://api.xposedornot.com/v1/breach-analytics?email=';

const MYDATA_SUBSCRIPTION_HEADERS = [
  'Email',
  'Status',
  'Subscribed At',
  'Last Form Response At',
  'Unsubscribed At',
  'Last Attempt At',
  'Last Successful Check At',
  'Baseline Established',
  'Current Breaches (JSON)',
  'Unsubscribe Token',
  'Last Error'
];

const MYDATA_HISTORY_HEADERS = [
  'Email',
  'Breach Key',
  'Breach Name',
  'First Seen At',
  'Last Seen At',
  'Current Status',
  'Alert Status',
  'Alert Sent At',
  'Details (JSON)'
];

function setupMyDataBreachMonitor() {
  const spreadsheet = SpreadsheetApp.getActiveSpreadsheet();
  if (!spreadsheet) {
    throw new Error('Open this script from the Google Sheet that will store My Data monitoring data.');
  }
  if (typeof Gmail === 'undefined') {
    throw new Error('Enable the Gmail API advanced service in the Apps Script project before setup.');
  }
  const sendAs = Gmail.Users.Settings.SendAs.list('me').sendAs || [];
  if (!sendAs.some(alias =>
    String(alias.sendAsEmail || '').toLowerCase() === MYDATA_SENDER_EMAIL.toLowerCase()
  )) {
    throw new Error(`Add ${MYDATA_SENDER_EMAIL} as a Gmail "Send mail as" address before setup.`);
  }
  if (!ScriptApp.getService().getUrl()) {
    throw new Error('Deploy this project as a web app before setup so unsubscribe links can work.');
  }

  getMyDataEmailItem_();
  PropertiesService.getScriptProperties().setProperty(MYDATA_SPREADSHEET_PROPERTY, spreadsheet.getId());
  ensureMyDataSheet_(spreadsheet, MYDATA_SUBSCRIPTIONS_SHEET, MYDATA_SUBSCRIPTION_HEADERS);
  ensureMyDataSheet_(spreadsheet, MYDATA_HISTORY_SHEET, MYDATA_HISTORY_HEADERS);

  const hasHourlyTrigger = ScriptApp.getProjectTriggers().some(trigger =>
    trigger.getHandlerFunction() === 'runMyDataBreachMonitor'
  );
  if (!hasHourlyTrigger) {
    ScriptApp.newTrigger('runMyDataBreachMonitor').timeBased().everyHours(1).create();
  }
}

function runMyDataBreachMonitor() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(1000)) {
    Logger.log('A My Data monitor run is already in progress.');
    return;
  }

  try {
    const spreadsheet = getMyDataSpreadsheet_();
    const subscriptionsSheet = ensureMyDataSheet_(
      spreadsheet,
      MYDATA_SUBSCRIPTIONS_SHEET,
      MYDATA_SUBSCRIPTION_HEADERS
    );
    const historySheet = ensureMyDataSheet_(
      spreadsheet,
      MYDATA_HISTORY_SHEET,
      MYDATA_HISTORY_HEADERS
    );

    syncMyDataSubscriptions_(subscriptionsSheet);
    const subscriptionRows = getMyDataSubscriptionRows_(subscriptionsSheet)
      .filter(subscription => subscription.values[1] === 'Active')
      .sort((first, second) =>
        getMyDataTime_(first.values[5]) - getMyDataTime_(second.values[5])
      )
      .slice(0, MYDATA_MAX_CHECKS_PER_RUN);

    let requestsMade = 0;
    for (const subscription of subscriptionRows) {
      const now = new Date();
      subscription.values[5] = now;
      subscription.values[10] = '';
      writeMyDataSubscription_(subscriptionsSheet, subscription);

      if (requestsMade > 0) Utilities.sleep(600);
      requestsMade++;

      try {
        const result = fetchMyDataBreaches_(String(subscription.values[0]));
        if (result.rateLimited) {
          subscription.values[10] = 'XposedOrNot rate limit reached; retrying on a later run.';
          writeMyDataSubscription_(subscriptionsSheet, subscription);
          Logger.log('XposedOrNot rate limit reached; ending this monitor run.');
          break;
        }

        const email = String(subscription.values[0]);
        const baselineEstablished = subscription.values[7] === true;
        const historyRows = getMyDataHistoryRows_(historySheet);
        const seenKeys = new Set(historyRows
          .filter(row => normalizeMyDataEmail_(row[0]) === normalizeMyDataEmail_(email))
          .map(row => String(row[1])));
        const newBreaches = baselineEstablished
          ? result.breaches.filter(breach => !seenKeys.has(breach.key))
          : [];

        if (newBreaches.length > 0) {
          sendMyDataBreachAlert_(email, newBreaches, String(subscription.values[9]));
        }

        updateMyDataHistory_(historySheet, email, result.breaches, {
          baselineEstablished: baselineEstablished,
          newBreachKeys: new Set(newBreaches.map(breach => breach.key))
        });

        subscription.values[6] = now;
        subscription.values[7] = true;
        subscription.values[8] = JSON.stringify(result.breaches.map(breach => ({
          key: breach.key,
          name: breach.name
        })));
        subscription.values[10] = '';
        writeMyDataSubscription_(subscriptionsSheet, subscription);
      } catch (error) {
        subscription.values[10] = String(error && error.message ? error.message : error).slice(0, 500);
        writeMyDataSubscription_(subscriptionsSheet, subscription);
        Logger.log(`My Data check failed for one subscription: ${subscription.values[10]}`);
      }
    }
  } finally {
    lock.releaseLock();
  }
}

function doGet(event) {
  const token = event && event.parameter ? String(event.parameter.token || '') : '';
  const subscription = findMyDataSubscriptionByToken_(token);
  if (!subscription || subscription.values[1] !== 'Active') {
    return HtmlService.createHtmlOutput(
      '<p>This unsubscribe link is invalid or the subscription is already inactive.</p>'
    ).setTitle('FoxURL My Data Alerts');
  }

  const actionUrl = `${ScriptApp.getService().getUrl()}?token=${encodeURIComponent(token)}`;
  const html = `<!doctype html>
    <html><head><meta name="viewport" content="width=device-width, initial-scale=1">
    <title>Unsubscribe from FoxURL alerts</title></head>
    <body style="font-family:Arial,sans-serif;max-width:560px;margin:48px auto;padding:0 20px">
      <h1>Unsubscribe from FoxURL My Data alerts</h1>
      <p>Confirm that you want to stop receiving new breach alerts.</p>
      <form method="post" action="${escapeMyDataHtml_(actionUrl)}">
        <input type="hidden" name="action" value="unsubscribe">
        <button type="submit">Unsubscribe</button>
      </form>
    </body></html>`;
  return HtmlService.createHtmlOutput(html).setTitle('Unsubscribe from FoxURL alerts');
}

function doPost(event) {
  const parameters = event && event.parameter ? event.parameter : {};
  const token = String(parameters.token || '');
  if (!token) {
    return ContentService.createTextOutput('Invalid unsubscribe request.');
  }

  const result = unsubscribeMyDataToken_(token);
  return ContentService.createTextOutput(result === 'unsubscribed'
    ? 'You have been unsubscribed from FoxURL My Data alerts.'
    : 'This subscription is already inactive or the link is invalid.');
}

function getMyDataEmailItem_() {
  const form = FormApp.openById(MYDATA_FORM_ID);
  const emailItem = form.getItems().find(item => String(item.getId()) === MYDATA_EMAIL_ITEM_ID);
  if (!emailItem) {
    throw new Error(`Google Form item ${MYDATA_EMAIL_ITEM_ID} was not found.`);
  }
  return emailItem;
}

function syncMyDataSubscriptions_(sheet) {
  getMyDataEmailItem_();
  const lastRow = sheet.getLastRow();
  const rows = lastRow > 1
    ? sheet.getRange(2, 1, lastRow - 1, MYDATA_SUBSCRIPTION_HEADERS.length).getValues()
    : [];
  const rowByEmail = new Map();
  rows.forEach((row, index) => {
    const key = normalizeMyDataEmail_(row[0]);
    if (key) rowByEmail.set(key, index);
  });

  const latestResponses = new Map();
  FormApp.openById(MYDATA_FORM_ID).getResponses().forEach(response => {
    const answer = response.getItemResponses().find(itemResponse =>
      String(itemResponse.getItem().getId()) === MYDATA_EMAIL_ITEM_ID
    );
    if (!answer || typeof answer.getResponse() !== 'string') return;

    const email = answer.getResponse().trim();
    const key = normalizeMyDataEmail_(email);
    if (!isValidMyDataEmail_(email)) {
      Logger.log('Skipped a form response with an invalid email address.');
      return;
    }

    const timestamp = response.getTimestamp();
    const existing = latestResponses.get(key);
    if (!existing || timestamp.getTime() > existing.timestamp.getTime()) {
      latestResponses.set(key, { email: email, timestamp: timestamp });
    }
  });

  latestResponses.forEach((response, key) => {
    const rowIndex = rowByEmail.get(key);
    if (rowIndex === undefined) {
      rows.push([
        response.email,
        'Active',
        response.timestamp,
        response.timestamp,
        '',
        '',
        '',
        false,
        '[]',
        Utilities.getUuid(),
        ''
      ]);
      rowByEmail.set(key, rows.length - 1);
      return;
    }

    const row = rows[rowIndex];
    const previousResponseAt = getMyDataDate_(row[3]);
    if (previousResponseAt && response.timestamp.getTime() <= previousResponseAt.getTime()) return;

    row[3] = response.timestamp;
    if (row[1] === 'Unsubscribed') {
      const unsubscribedAt = getMyDataDate_(row[4]);
      if (unsubscribedAt && response.timestamp.getTime() <= unsubscribedAt.getTime()) return;
      row[1] = 'Active';
      row[2] = response.timestamp;
      row[4] = '';
      row[9] = Utilities.getUuid();
    }
  });

  if (rows.length > 0) {
    sheet.getRange(2, 1, rows.length, MYDATA_SUBSCRIPTION_HEADERS.length).setValues(rows);
  }
}

function fetchMyDataBreaches_(email) {
  const url = `${MYDATA_API_URL}${encodeURIComponent(email)}`;
  const response = UrlFetchApp.fetch(url, {
    headers: { Accept: 'application/json' },
    muteHttpExceptions: true
  });
  const status = response.getResponseCode();
  if (status === 429) return { rateLimited: true, breaches: [] };
  if (status !== 200) throw new Error(`XposedOrNot returned HTTP ${status}.`);

  const data = JSON.parse(response.getContentText());
  if (data && data.ExposedBreaches === null) return { rateLimited: false, breaches: [] };
  const details = data && data.ExposedBreaches && data.ExposedBreaches.breaches_details;
  if (!Array.isArray(details)) {
    throw new Error('XposedOrNot returned an unexpected breach response.');
  }

  const breachesByKey = new Map();
  details.forEach(detail => {
    if (!detail || typeof detail !== 'object') {
      throw new Error('XposedOrNot returned an invalid breach record.');
    }
    const name = String(detail.breach || '').trim();
    const key = name.toLowerCase();
    if (!key) throw new Error('XposedOrNot returned a breach without a name.');
    if (breachesByKey.has(key)) return;

    breachesByKey.set(key, {
      key: key,
      name: name,
      year: String(detail.xposed_date || ''),
      industry: String(detail.industry || ''),
      data: String(detail.xposed_data || ''),
      details: String(detail.details || ''),
      references: typeof detail.references === 'string' ? detail.references : ''
    });
  });

  return { rateLimited: false, breaches: [...breachesByKey.values()] };
}

function updateMyDataHistory_(sheet, email, currentBreaches, options) {
  const lastRow = sheet.getLastRow();
  const rows = lastRow > 1
    ? sheet.getRange(2, 1, lastRow - 1, MYDATA_HISTORY_HEADERS.length).getValues()
    : [];
  const normalizedEmail = normalizeMyDataEmail_(email);
  const currentByKey = new Map(currentBreaches.map(breach => [breach.key, breach]));
  const historyRowByKey = new Map();
  const now = new Date();

  rows.forEach((row, index) => {
    if (normalizeMyDataEmail_(row[0]) !== normalizedEmail) return;
    historyRowByKey.set(String(row[1]), index);
    const breach = currentByKey.get(String(row[1]));
    if (breach) {
      row[2] = breach.name;
      row[4] = now;
      row[5] = 'Current';
      row[8] = JSON.stringify(breach);
    } else if (row[5] === 'Current') {
      row[5] = 'Not returned by latest check';
    }
  });

  currentBreaches.forEach(breach => {
    const existingIndex = historyRowByKey.get(breach.key);
    if (existingIndex !== undefined) return;

    rows.push([
      email,
      breach.key,
      breach.name,
      now,
      now,
      'Current',
      options.baselineEstablished ? 'Sent' : 'Baseline',
      options.baselineEstablished && options.newBreachKeys.has(breach.key) ? now : '',
      JSON.stringify(breach)
    ]);
  });

  if (rows.length > 0) {
    sheet.getRange(2, 1, rows.length, MYDATA_HISTORY_HEADERS.length).setValues(rows);
  }
}

function sendMyDataBreachAlert_(email, breaches, token) {
  const unsubscribeUrl = getMyDataUnsubscribeUrl_(token);
  const subject = 'New data breach exposure found';
  const textBody = [
    'A new data breach associated with your email was found by XposedOrNot.',
    '',
    ...breaches.map(formatMyDataBreachText_),
    '',
    `Unsubscribe: ${unsubscribeUrl}`
  ].join('\n');
  const htmlBody = `<div style="font-family:Arial,sans-serif;max-width:640px;margin:auto">
    <h2>New data breach exposure found</h2>
    <p>XposedOrNot found new breach information associated with your subscribed email address.</p>
    ${breaches.map(formatMyDataBreachHtml_).join('')}
    <p><a href="${escapeMyDataHtml_(unsubscribeUrl)}">Unsubscribe from these alerts</a></p>
  </div>`;
  const boundary = `foxurl_${Utilities.getUuid().replace(/-/g, '')}`;
  const mimeMessage = [
    `From: ${MYDATA_SENDER_NAME} <${MYDATA_SENDER_EMAIL}>`,
    `To: ${email}`,
    `Subject: ${subject}`,
    `MIME-Version: 1.0`,
    `List-Unsubscribe: <${unsubscribeUrl}>`,
    'List-Unsubscribe-Post: List-Unsubscribe=One-Click',
    `Content-Type: multipart/alternative; boundary="${boundary}"`,
    '',
    `--${boundary}`,
    'Content-Type: text/plain; charset=UTF-8',
    'Content-Transfer-Encoding: base64',
    wrapMyDataBase64_(textBody),
    `--${boundary}`,
    'Content-Type: text/html; charset=UTF-8',
    'Content-Transfer-Encoding: base64',
    wrapMyDataBase64_(htmlBody),
    `--${boundary}--`
  ].join('\r\n');

  const raw = Utilities.base64EncodeWebSafe(mimeMessage, Utilities.Charset.UTF_8).replace(/=+$/, '');
  Gmail.Users.Messages.send({ raw: raw }, 'me');
}

function formatMyDataBreachText_(breach) {
  return [
    breach.name,
    breach.year ? `Year: ${breach.year}` : '',
    breach.industry ? `Industry: ${breach.industry}` : '',
    breach.data ? `Exposed data: ${breach.data}` : '',
    breach.details ? `Details: ${breach.details}` : '',
    /^https:\/\//i.test(breach.references) ? `Reference: ${breach.references}` : ''
  ].filter(Boolean).join('\n');
}

function formatMyDataBreachHtml_(breach) {
  const fields = [
    breach.year && `<p><strong>Year:</strong> ${escapeMyDataHtml_(breach.year)}</p>`,
    breach.industry && `<p><strong>Industry:</strong> ${escapeMyDataHtml_(breach.industry)}</p>`,
    breach.data && `<p><strong>Exposed data:</strong> ${escapeMyDataHtml_(breach.data)}</p>`,
    breach.details && `<p>${escapeMyDataHtml_(breach.details)}</p>`,
    /^https:\/\//i.test(breach.references) &&
      `<p><a href="${escapeMyDataHtml_(breach.references)}">Breach reference</a></p>`
  ].filter(Boolean).join('');
  return `<section style="border:1px solid #ddd;border-radius:8px;padding:12px;margin:12px 0">
    <h3>${escapeMyDataHtml_(breach.name)}</h3>${fields}
  </section>`;
}

function unsubscribeMyDataToken_(token) {
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const subscription = findMyDataSubscriptionByToken_(token);
    if (!subscription || subscription.values[1] !== 'Active') return 'inactive';
    subscription.values[1] = 'Unsubscribed';
    subscription.values[4] = new Date();
    writeMyDataSubscription_(subscription.sheet, subscription);
    return 'unsubscribed';
  } finally {
    lock.releaseLock();
  }
}

function findMyDataSubscriptionByToken_(token) {
  if (!/^[0-9a-f-]{36}$/i.test(token)) return null;
  const sheet = ensureMyDataSheet_(
    getMyDataSpreadsheet_(),
    MYDATA_SUBSCRIPTIONS_SHEET,
    MYDATA_SUBSCRIPTION_HEADERS
  );
  return getMyDataSubscriptionRows_(sheet)
    .find(subscription => String(subscription.values[9]) === token) || null;
}

function getMyDataSubscriptionRows_(sheet) {
  const lastRow = sheet.getLastRow();
  if (lastRow < 2) return [];
  return sheet.getRange(2, 1, lastRow - 1, MYDATA_SUBSCRIPTION_HEADERS.length)
    .getValues()
    .map((values, index) => ({ row: index + 2, values: values, sheet: sheet }));
}

function writeMyDataSubscription_(sheet, subscription) {
  sheet.getRange(subscription.row, 1, 1, MYDATA_SUBSCRIPTION_HEADERS.length)
    .setValues([subscription.values]);
}

function getMyDataHistoryRows_(sheet) {
  const lastRow = sheet.getLastRow();
  return lastRow < 2
    ? []
    : sheet.getRange(2, 1, lastRow - 1, MYDATA_HISTORY_HEADERS.length).getValues();
}

function getMyDataSpreadsheet_() {
  const properties = PropertiesService.getScriptProperties();
  let spreadsheetId = properties.getProperty(MYDATA_SPREADSHEET_PROPERTY);
  if (!spreadsheetId) {
    const activeSpreadsheet = SpreadsheetApp.getActiveSpreadsheet();
    if (!activeSpreadsheet) {
      throw new Error('Run setupMyDataBreachMonitor() from the linked Google Sheet first.');
    }
    spreadsheetId = activeSpreadsheet.getId();
    properties.setProperty(MYDATA_SPREADSHEET_PROPERTY, spreadsheetId);
  }
  return SpreadsheetApp.openById(spreadsheetId);
}

function ensureMyDataSheet_(spreadsheet, name, headers) {
  let sheet = spreadsheet.getSheetByName(name);
  if (!sheet) sheet = spreadsheet.insertSheet(name);
  if (sheet.getLastRow() === 0) {
    sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
    sheet.setFrozenRows(1);
    return sheet;
  }

  const existingHeaders = sheet.getRange(1, 1, 1, headers.length).getValues()[0];
  if (headers.some((header, index) => existingHeaders[index] !== header)) {
    throw new Error(`The "${name}" sheet has unexpected headers; refusing to overwrite it.`);
  }
  return sheet;
}

function getMyDataUnsubscribeUrl_(token) {
  const webAppUrl = ScriptApp.getService().getUrl();
  if (!webAppUrl) throw new Error('Deploy the Apps Script as a web app before sending alerts.');
  return `${webAppUrl}?token=${encodeURIComponent(token)}`;
}

function normalizeMyDataEmail_(email) {
  return String(email || '').trim().toLowerCase();
}

function isValidMyDataEmail_(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(email || '').trim());
}

function getMyDataDate_(value) {
  if (value instanceof Date && Number.isFinite(value.getTime())) return value;
  if (!value) return null;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date : null;
}

function getMyDataTime_(value) {
  const date = getMyDataDate_(value);
  return date ? date.getTime() : 0;
}

function escapeMyDataHtml_(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function wrapMyDataBase64_(value) {
  return Utilities.base64Encode(value, Utilities.Charset.UTF_8).match(/.{1,76}/g).join('\r\n');
}
