const SPREADSHEET_ID = '19c9vJhO4qMdCP1O7rwWP_aUZyTqQrTwnzWWxtH7zDdE';
const DEFAULT_SHEET_NAME = 'CM Record Warranty';
const DRIVE_FOLDER_ID = '1D63gZYe2e5NYI1JkXLZcOq9b97LPyRVF';
const DRIVE_FOLDER_NAME = 'SmartService_Images';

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
      try {
        const contentType = data.imageFile.type || 'image/jpeg';
        const rawName = data.imageFile.name || 'repair-image.jpg';
        const safeSerial = String(data.serialNumber || 'repair')
          .trim()
          .replace(/[^a-zA-Z0-9_-]/g, '_');
        const timestamp = Utilities.formatDate(new Date(), 'Asia/Bangkok', 'yyyyMMdd_HHmmss');
        const fileName = safeSerial + '_' + timestamp + '_' + rawName;

        const blob = Utilities.newBlob(
          Utilities.base64Decode(data.imageFile.data),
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
      } catch (driveErr) {
        imageUrl = 'อัปโหลดรูปไม่สำเร็จ: ' + driveErr.message;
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

    return ContentService.createTextOutput(
      JSON.stringify({
        status: 'success',
        message: 'บันทึกข้อมูลแจ้งซ่อมลงแผ่นงาน ' + sheetName + ' เรียบร้อยแล้ว',
        imageUrl: imageUrl,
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
