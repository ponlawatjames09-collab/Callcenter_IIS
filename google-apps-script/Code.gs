const SPREADSHEET_ID = '19c9vJhO4qMdCP1O7rwWP_aUZyTqQrTwnzWWxtH7zDdE';
const DEFAULT_SHEET_NAME = 'CM Record Warranty';
const DRIVE_FOLDER_ID = '1D63gZYe2e5NYI1JkXLZcOq9b97LPyRVF';
const DRIVE_FOLDER_NAME = 'SmartService_Images';

// ตั้งค่า Token ลับผ่าน Apps Script > Project Settings > Script Properties
// (LINE_CHANNEL_ACCESS_TOKEN และ TELEGRAM_BOT_TOKEN) เพื่อความปลอดภัยไม่ให้หลุดบน GitHub
function getNotificationConfig() {
  const props = PropertiesService.getScriptProperties();
  return {
    lineChannelAccessToken:
      props.getProperty('LINE_CHANNEL_ACCESS_TOKEN') || '',
    lineTargetId:
      props.getProperty('LINE_GROUP_ID') || 'U6299f07e82be6a58c5d5342d281bf156',
    telegramBotToken: props.getProperty('TELEGRAM_BOT_TOKEN') || '',
    telegramChatId:
      props.getProperty('TELEGRAM_CHAT_ID') || '-1004379656642',
  };
}

// รันฟังก์ชันนี้ใน Apps Script Editor 1 ครั้งหลังวางโค้ด เพื่ออนุญาตสิทธิ์ Sheets + Drive + UrlFetchApp
function authorizePermissions() {
  const ss = SpreadsheetApp.openById(SPREADSHEET_ID);
  const folder = DriveApp.getFolderById(DRIVE_FOLDER_ID);
  const res = UrlFetchApp.fetch('https://api.line.me', { muteHttpExceptions: true });
  Logger.log(
    'Sheet OK: ' +
      ss.getName() +
      ' | Drive Folder OK: ' +
      folder.getName() +
      ' | Network OK: ' +
      res.getResponseCode()
  );
}

function buildRepairNotificationMessage(obj, imageUrl) {
  return (
    '📢 แจ้งซ่อมใหม่ (Smart Service)\n' +
    '🏥 โรงพยาบาล: ' + (obj.hospital || '-') + '\n' +
    '👤 ผู้แจ้ง: ' + (obj.contactName || '-') + '\n' +
    '📞 เบอร์โทร: ' + (obj.contactPhone || '-') + '\n' +
    '🛠 อุปกรณ์/รุ่น: ' + (obj.equipment || '-') + '\n' +
    '🔢 Serial Number: ' + (obj.serialNumber || '-') + '\n' +
    '📆 วันที่ติดตั้ง (IB Date): ' + (obj.ibdate || '-') + '\n' +
    '🛡 วันหมดประกัน (Expiry Date): ' + (obj.expirydate || '-') + '\n' +
    '⚠️ อาการเสีย: ' + (obj.problem || '-') + '\n' +
    '📅 วันที่แจ้ง: ' + (obj.reportDate || '-') + '\n' +
    '👨‍🔧 วิศวกรรับผิดชอบ: ' + (obj.engineer ? obj.engineer : '-') + '\n' +
    '🖼 ดูรูปภาพ: ' + (imageUrl || 'ไม่มีรูปภาพประกอบ')
  );
}

function sendLineNotification(messageText, config) {
  if (!config.lineChannelAccessToken || !config.lineTargetId) {
    return { sent: false, reason: 'missing_config' };
  }

  const res = UrlFetchApp.fetch('https://api.line.me/v2/bot/message/push', {
    method: 'post',
    contentType: 'application/json',
    headers: {
      Authorization: 'Bearer ' + config.lineChannelAccessToken,
    },
    payload: JSON.stringify({
      to: config.lineTargetId,
      messages: [{ type: 'text', text: messageText }],
    }),
    muteHttpExceptions: true,
  });

  const code = res.getResponseCode();
  if (code < 200 || code >= 300) {
    throw new Error('LINE OA HTTP ' + code + ': ' + res.getContentText());
  }
  return { sent: true };
}

function sendTelegramNotification(messageText, config) {
  if (!config.telegramBotToken || !config.telegramChatId) {
    return { sent: false, reason: 'missing_config' };
  }

  const url = 'https://api.telegram.org/bot' + config.telegramBotToken + '/sendMessage';
  const res = UrlFetchApp.fetch(url, {
    method: 'post',
    contentType: 'application/json',
    payload: JSON.stringify({
      chat_id: config.telegramChatId,
      text: messageText,
      disable_web_page_preview: false,
    }),
    muteHttpExceptions: true,
  });

  const code = res.getResponseCode();
  if (code < 200 || code >= 300) {
    throw new Error('Telegram HTTP ' + code + ': ' + res.getContentText());
  }
  return { sent: true };
}

function doGet() {
  return ContentService.createTextOutput(
    JSON.stringify({
      status: 'ok',
      spreadsheetId: SPREADSHEET_ID,
      spreadsheetName: 'All QR Code Service',
      sheetName: DEFAULT_SHEET_NAME,
      driveFolderId: DRIVE_FOLDER_ID,
      driveFolderName: DRIVE_FOLDER_NAME,
    })
  ).setMimeType(ContentService.MimeType.JSON);
}

function doPost(e) {
  try {
    const raw = e && e.postData && e.postData.contents ? e.postData.contents : '{}';
    const data = JSON.parse(raw);

    const spreadsheetId = data.spreadsheetId || SPREADSHEET_ID;
    const sheetName = data.sheetName || data.targetSheet || DEFAULT_SHEET_NAME;
    const folderId = data.driveFolderId || data.folderId || DRIVE_FOLDER_ID;

    const ss = SpreadsheetApp.openById(spreadsheetId);
    let sheet = ss.getSheetByName(sheetName);
    if (!sheet) {
      sheet = ss.insertSheet(sheetName);
    }

    if (sheet.getLastRow() === 0) {
      sheet.appendRow([
        'Timestamp',
        'Hospital',
        'Contact Name',
        'Contact Phone',
        'Equipment',
        'Serial Number',
        'IB Date',
        'Expiry Date',
        'Problem',
        'Report Date',
        'Engineer',
        'Image URL',
      ]);
    }

    let imageUrl = '';
    if (data.imageFile && data.imageFile.data) {
      const cleanBase64 = String(data.imageFile.data)
        .replace(/^data:[^;]+;base64,/, '')
        .replace(/\s+/g, '');

      if (cleanBase64) {
        const contentType = data.imageFile.type || 'image/jpeg';
        const rawName = data.imageFile.name || 'repair-image.jpg';
        const safeSerial = String(data.serialNumber || 'repair')
          .trim()
          .replace(/[^a-zA-Z0-9_-]/g, '_');
        const timestamp = Utilities.formatDate(new Date(), 'Asia/Bangkok', 'yyyyMMdd_HHmmss');
        const fileName = safeSerial + '_' + timestamp + '_' + rawName;

        const blob = Utilities.newBlob(
          Utilities.base64Decode(cleanBase64),
          contentType,
          fileName
        );
        const folder = DriveApp.getFolderById(folderId);
        const file = folder.createFile(blob);
        try {
          file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
        } catch (shareErr) {
          // กรณี Shared Drive หรือ Domain จำกัดการแชร์สาธารณะ
        }
        imageUrl = file.getUrl();
      }
    }

    sheet.appendRow([
      new Date(),
      data.hospital || '',
      data.contactName || '',
      data.contactPhone || '',
      data.equipment || '',
      data.serialNumber || '',
      data.ibdate || '',
      data.expirydate || '',
      data.problem || '',
      data.reportDate || '',
      data.engineer || '',
      imageUrl,
    ]);

    const config = getNotificationConfig();
    const messageText = buildRepairNotificationMessage(data, imageUrl);
    const notificationResults = { line: false, telegram: false, errors: [] };

    try {
      const lineRes = sendLineNotification(messageText, config);
      notificationResults.line = lineRes.sent;
    } catch (lineErr) {
      notificationResults.errors.push(lineErr.message);
    }

    try {
      const tgRes = sendTelegramNotification(messageText, config);
      notificationResults.telegram = tgRes.sent;
    } catch (tgErr) {
      notificationResults.errors.push(tgErr.message);
    }

    return ContentService.createTextOutput(
      JSON.stringify({
        status: 'success',
        message: imageUrl
          ? 'บันทึกข้อมูลและอัปโหลดรูปภาพลงแผ่นงาน ' + sheetName + ' เรียบร้อยแล้ว'
          : 'บันทึกข้อมูลแจ้งซ่อมลงแผ่นงาน ' + sheetName + ' เรียบร้อยแล้ว',
        imageUrl: imageUrl,
        notifications: notificationResults,
      })
    ).setMimeType(ContentService.MimeType.JSON);
  } catch (err) {
    return ContentService.createTextOutput(
      JSON.stringify({
        status: 'error',
        message: 'เกิดข้อผิดพลาด: ' + err.message,
      })
    ).setMimeType(ContentService.MimeType.JSON);
  }
}
