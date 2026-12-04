/**
 * WINE CELLAR - GOOGLE APPS SCRIPT BACKEND
 * ============================================================
 * REST API for the wine cellar Google Sheet, plus the AI Sommelier chat proxy.
 *
 * HOW TO USE THIS FILE
 * 1. Open your Google Sheet > Extensions > Apps Script.
 * 2. Replace the code with this file and Save.
 * 3. Project Settings (gear icon) > Script properties > Add script property:
 *      Name:  GEMINI_API_KEY      Value: your key
 *    The key lives ONLY there. Never paste it into this file or into GitHub.
 * 4. Run `addMissingColumns` once (adds the photoUrl column to your existing sheet).
 * 5. Run `installQuarterlyBackup` once (sets up the backup, see below).
 * 6. Deploy > Manage deployments > Edit (pencil) > Version: New version > Deploy.
 *    Execute as: Me. Who has access: Anyone. (The web address stays the same.)
 *
 * NOTE: This version has NOT been run against your real Sheet by Claude. Test it
 * on a copy of the Sheet first, or check the first few actions in the app.
 */

// CONFIGURATION
const SHEET_NAME = 'WineCellar';
const CHAT_DAILY_LIMIT = 100;   // AI chat messages per day. Change as you like.
const SCAN_DAILY_LIMIT = 30;    // Bottle scans per day (used when scanning is added).
const BACKUP_FOLDER_NAME = 'Wine Cellar Backups';

// Single source of truth for sheet columns (new ones go at the end).
const HEADERS = [
  'id', 'wineName', 'producer', 'vintage', 'varietal', 'masterVarietal',
  'designation', 'vineyard', 'country', 'region', 'subRegion', 'appellation',
  'quantity', 'quantityConsumed', 'size', 'type', 'color', 'purchaseDate',
  'purchasePrice', 'currentValue', 'drinkWindowStart', 'drinkWindowEnd',
  'windowSource', 'communityScore', 'communityNotes', 'personalScore',
  'personalNotes', 'tastingNotes', 'foodPairings', 'storageLocation', 'iWine',
  'dateAdded', 'photoUrl'
];

function getGeminiKey_() {
  return PropertiesService.getScriptProperties().getProperty('GEMINI_API_KEY');
}

/** Handle OPTIONS requests for CORS preflight */
function doOptions(e) {
  return ContentService.createTextOutput('').setMimeType(ContentService.MimeType.TEXT);
}

/** HTTP GET */
function doGet(e) {
  try {
    const action = e.parameter.action;
    const callback = e.parameter.callback;
    switch (action) {
      case 'getAll':
        return getAllWines(callback);
      case 'getById':
        return getWineById(e.parameter.id);
      default:
        return createResponse({ error: 'Invalid action' }, 400);
    }
  } catch (error) {
    return createResponse({ error: error.toString() }, 500);
  }
}

/** HTTP POST (create, update, delete, consume, chat) */
function doPost(e) {
  try {
    const data = JSON.parse(e.postData.contents);
    switch (data.action) {
      case 'add':
        return addWine(data.wine);
      case 'update':
        return updateWine(data.id, data.wine);
      case 'delete':
        return deleteWine(data.id);
      case 'consume':
        return consumeBottle(data.id);
      case 'chat':
        return handleChat(data.systemPrompt, data.messages);
      default:
        return createResponse({ error: 'Invalid action' }, 400);
    }
  } catch (error) {
    return createResponse({ error: error.toString() }, 500);
  }
}

/**
 * Daily usage counter. Returns true if the call is allowed and counts it.
 * Counts reset each day (script time zone). Uses a lock so two calls at once
 * cannot slip past the limit.
 */
function takeDailyAllowance_(name, limit) {
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const props = PropertiesService.getScriptProperties();
    const today = Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyy-MM-dd');
    const key = 'usage_' + name;
    const stored = JSON.parse(props.getProperty(key) || '{}');
    const count = stored.day === today ? stored.count : 0;
    if (count >= limit) return false;
    props.setProperty(key, JSON.stringify({ day: today, count: count + 1 }));
    return true;
  } finally {
    lock.releaseLock();
  }
}

/** AI Sommelier: chat proxy to the Gemini API (read-only: it never changes the Sheet) */
function handleChat(systemPrompt, messages) {
  try {
    const apiKey = getGeminiKey_();
    if (!apiKey) {
      return createResponse({ error: 'Gemini API key not configured (Script properties > GEMINI_API_KEY).' });
    }
    if (!Array.isArray(messages) || messages.length === 0) {
      return createResponse({ error: 'No messages.' });
    }
    if (!takeDailyAllowance_('chat', CHAT_DAILY_LIMIT)) {
      return createResponse({ error: 'Daily chat limit reached (' + CHAT_DAILY_LIMIT + '). It resets tomorrow.' });
    }

    const contents = messages.map(function (m) {
      return {
        role: m.role === 'assistant' ? 'model' : 'user',
        parts: [{ text: String(m.content) }]
      };
    });

    const payload = {
      contents: contents,
      generationConfig: { maxOutputTokens: 8192, temperature: 0.7 }
    };
    // Proper system instruction instead of a fake first chat turn
    if (systemPrompt) {
      payload.systemInstruction = { parts: [{ text: String(systemPrompt) }] };
    }

    const url = 'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent';
    const response = UrlFetchApp.fetch(url, {
      method: 'post',
      contentType: 'application/json',
      headers: { 'x-goog-api-key': apiKey }, // header, not URL, so the key is not logged in the address
      payload: JSON.stringify(payload),
      muteHttpExceptions: true
    });

    const code = response.getResponseCode();
    const text = response.getContentText();
    if (code !== 200) {
      return createResponse({ error: 'Gemini API error ' + code });
    }
    const result = JSON.parse(text);
    const parts = result.candidates && result.candidates[0] && result.candidates[0].content &&
      result.candidates[0].content.parts;
    if (!parts || !parts[0] || !parts[0].text) {
      return createResponse({ error: 'Gemini returned no answer. Try rephrasing.' });
    }
    return createResponse({ reply: parts[0].text });
  } catch (err) {
    return createResponse({ error: 'Chat error: ' + err.message });
  }
}

/** Get all wines */
function getAllWines(callback) {
  const sheet = getSheet();
  const data = sheet.getDataRange().getValues();
  let output = { wines: [] };
  if (data.length > 1) {
    const headers = data[0];
    for (let i = 1; i < data.length; i++) {
      const wine = {};
      headers.forEach((header, index) => { wine[header] = data[i][index]; });
      output.wines.push(wine);
    }
  }
  const json = JSON.stringify(output);
  if (callback) {
    return ContentService.createTextOutput(callback + '(' + json + ')')
      .setMimeType(ContentService.MimeType.JAVASCRIPT);
  }
  return ContentService.createTextOutput(json).setMimeType(ContentService.MimeType.JSON);
}

/** Get one wine by id */
function getWineById(id) {
  const sheet = getSheet();
  const data = sheet.getDataRange().getValues();
  const headers = data[0];
  for (let i = 1; i < data.length; i++) {
    if (data[i][0] == id) {
      const wine = {};
      headers.forEach((header, index) => { wine[header] = data[i][index]; });
      return createResponse({ wine: wine });
    }
  }
  return createResponse({ error: 'Wine not found' }, 404);
}

/** Add a new wine */
function addWine(wine) {
  const sheet = getSheet();
  const headers = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0];
  const lastRow = sheet.getLastRow();
  const newId = lastRow > 1 ? parseInt(sheet.getRange(lastRow, 1).getValue()) + 1 : 1;

  const rowData = headers.map(header => {
    if (header === 'id') return newId;
    if (header === 'dateAdded') return new Date().toISOString().split('T')[0];
    return wine[header] || '';
  });
  sheet.appendRow(rowData);
  return createResponse({ success: true, message: 'Wine added successfully', id: newId });
}

/** Update an existing wine */
function updateWine(id, wine) {
  const sheet = getSheet();
  const data = sheet.getDataRange().getValues();
  const headers = data[0];
  for (let i = 1; i < data.length; i++) {
    if (data[i][0] == id) {
      headers.forEach((header, index) => {
        if (header !== 'id' && header !== 'dateAdded' && wine.hasOwnProperty(header)) {
          sheet.getRange(i + 1, index + 1).setValue(wine[header]);
        }
      });
      return createResponse({ success: true, message: 'Wine updated successfully' });
    }
  }
  return createResponse({ error: 'Wine not found' }, 404);
}

/** Delete a wine */
function deleteWine(id) {
  const sheet = getSheet();
  const data = sheet.getDataRange().getValues();
  for (let i = 1; i < data.length; i++) {
    if (data[i][0] == id) {
      sheet.deleteRow(i + 1);
      return createResponse({ success: true, message: 'Wine deleted successfully' });
    }
  }
  return createResponse({ error: 'Wine not found' }, 404);
}

/** Consume a bottle (quantity down, consumed up) */
function consumeBottle(id) {
  const sheet = getSheet();
  const data = sheet.getDataRange().getValues();
  const headers = data[0];
  const qtyIndex = headers.indexOf('quantity');
  const consumedIndex = headers.indexOf('quantityConsumed');
  for (let i = 1; i < data.length; i++) {
    if (data[i][0] == id) {
      const currentQty = parseInt(data[i][qtyIndex]) || 0;
      const currentConsumed = parseInt(data[i][consumedIndex]) || 0;
      if (currentQty <= 0) {
        return createResponse({ error: 'No bottles available to consume' }, 400);
      }
      sheet.getRange(i + 1, qtyIndex + 1).setValue(currentQty - 1);
      sheet.getRange(i + 1, consumedIndex + 1).setValue(currentConsumed + 1);
      return createResponse({
        success: true,
        message: 'Bottle consumed successfully',
        newQuantity: currentQty - 1,
        newConsumed: currentConsumed + 1
      });
    }
  }
  return createResponse({ error: 'Wine not found' }, 404);
}

/** Get or create the sheet */
function getSheet() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sheet = ss.getSheetByName(SHEET_NAME);
  if (!sheet) {
    sheet = ss.insertSheet(SHEET_NAME);
    initializeSheet(sheet);
  }
  return sheet;
}

/** Write headers on a brand-new sheet */
function initializeSheet(sheet) {
  sheet.getRange(1, 1, 1, HEADERS.length).setValues([HEADERS]);
  sheet.getRange(1, 1, 1, HEADERS.length).setFontWeight('bold');
  sheet.setFrozenRows(1);
}

/**
 * Run ONCE by hand. Adds any column from HEADERS that your sheet lacks
 * (today: photoUrl) at the end. Never changes or removes existing columns.
 */
function addMissingColumns() {
  const sheet = getSheet();
  const existing = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0];
  const missing = HEADERS.filter(h => existing.indexOf(h) === -1);
  if (missing.length === 0) {
    Logger.log('Nothing to add. All columns exist.');
    return;
  }
  sheet.getRange(1, existing.length + 1, 1, missing.length).setValues([missing]).setFontWeight('bold');
  Logger.log('Added columns: ' + missing.join(', '));
}

/**
 * BACKUP: copies the whole spreadsheet into a Drive folder named
 * "Wine Cellar Backups". Never deletes old backups.
 */
function backupSheet() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const stamp = Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyy-MM-dd');
  const folders = DriveApp.getFoldersByName(BACKUP_FOLDER_NAME);
  const folder = folders.hasNext() ? folders.next() : DriveApp.createFolder(BACKUP_FOLDER_NAME);
  const copy = ss.copy(ss.getName() + ' - backup ' + stamp);
  const file = DriveApp.getFileById(copy.getId());
  folder.addFile(file);
  DriveApp.getRootFolder().removeFile(file); // move out of My Drive root into the backup folder
  Logger.log('Backup saved: ' + file.getUrl());
}

/** Monthly trigger target: only runs in Jan, Apr, Jul, Oct = every 3 months. */
function quarterlyBackupCheck() {
  const month = new Date().getMonth(); // 0 = January
  if (month % 3 === 0) backupSheet();
}

/**
 * Run ONCE by hand. Creates a trigger that wakes on the 1st of each month;
 * quarterlyBackupCheck then backs up every 3rd month. Google asks you to
 * approve Drive access the first time.
 */
function installQuarterlyBackup() {
  ScriptApp.getProjectTriggers().forEach(t => {
    if (t.getHandlerFunction() === 'quarterlyBackupCheck') ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('quarterlyBackupCheck').timeBased().onMonthDay(1).atHour(6).create();
  Logger.log('Quarterly backup installed (Jan, Apr, Jul, Oct, 1st, about 6am).');
}

/** Standard JSON response */
function createResponse(data, statusCode = 200) {
  return ContentService.createTextOutput(JSON.stringify(data)).setMimeType(ContentService.MimeType.JSON);
}

/** Run by hand to create/verify the sheet structure */
function createInitialSheet() {
  getSheet();
  Logger.log('Sheet created/verified: ' + SHEET_NAME);
}
