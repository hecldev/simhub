const http = require('http');
const { ensureRotatedLogin } = require('./dev-helpers');

const PORT = process.env.PORT || 3000;
const BASE_URL = `http://localhost:${PORT}`;

// Helper to make HTTP requests in Node.js without external dependencies
function request(path, method = 'GET', body = null, token = null) {
  return new Promise((resolve, reject) => {
    const url = `${BASE_URL}${path}`;
    const headers = {
      'Content-Type': 'application/json'
    };
    if (token) {
      headers['Authorization'] = `Bearer ${token}`;
    }

    const options = {
      method,
      headers
    };

    const req = http.request(url, options, (res) => {
      let data = '';
      res.on('data', (chunk) => {
        data += chunk;
      });

      res.on('end', () => {
        try {
          const parsed = data ? JSON.parse(data) : {};
          resolve({
            status: res.statusCode,
            headers: res.headers,
            body: parsed
          });
        } catch (err) {
          resolve({
            status: res.statusCode,
            headers: res.headers,
            body: data
          });
        }
      });
    });

    req.on('error', (err) => {
      reject(err);
    });

    if (body) {
      req.write(JSON.stringify(body));
    }
    req.end();
  });
}

// Raw-body request for file upload/download: returns the body as a Buffer.
function rawRequest(path, method, buffer = null, headers = {}, token = null) {
  return new Promise((resolve, reject) => {
    const allHeaders = { ...headers };
    if (token) allHeaders['Authorization'] = `Bearer ${token}`;
    if (buffer) allHeaders['Content-Length'] = buffer.length;
    const req = http.request(`${BASE_URL}${path}`, { method, headers: allHeaders }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const body = Buffer.concat(chunks);
        let json = null;
        try { json = JSON.parse(body.toString('utf8')); } catch { /* binary */ }
        resolve({ status: res.statusCode, headers: res.headers, body, json });
      });
    });
    req.on('error', reject);
    if (buffer) req.write(buffer);
    req.end();
  });
}

function uploadFile(scenarioId, buffer, name, token, type = 'application/octet-stream') {
  return rawRequest(`/api/scenarios/${scenarioId}/files`, 'POST', buffer,
    { 'Content-Type': type, 'X-File-Name': encodeURIComponent(name) }, token);
}

async function runTests() {
  console.log('=== STARTING SIMHUB COMPREHENSIVE QA TEST ===\n');
  let testCount = 0;
  let passCount = 0;

  function assert(condition, message) {
    testCount++;
    if (condition) {
      passCount++;
      console.log(`✅ PASS: ${message}`);
    } else {
      console.error(`❌ FAIL: ${message}`);
    }
  }

  try {
    // -------------------------------------------------------------
    // TEST 1: Login as Admin
    // -------------------------------------------------------------
    // On a fresh install the seeded accounts are on a provisional password
    // that blocks all other endpoints; ensureRotatedLogin completes the
    // forced rotation (ending on the same documented password) so the rest
    // of the suite can exercise the API.
    console.log('Testing Admin Authentication...');
    const adminLoginRes = await ensureRotatedLogin(BASE_URL, 'admin@simhub.local', 'admin123');
    
    assert(adminLoginRes.status === 200, 'Admin login returns 200 OK');
    assert(adminLoginRes.body.token !== undefined, 'Admin login returns a session token');
    assert(adminLoginRes.body.user.role === 'Admin', 'Admin user profile has "Admin" role');
    
    const adminToken = adminLoginRes.body.token;

    // -------------------------------------------------------------
    // TEST 2: Login as Read-Only Faculty
    // -------------------------------------------------------------
    console.log('\nTesting Faculty Authentication...');
    const facultyLoginRes = await ensureRotatedLogin(BASE_URL, 'faculty@simhub.local', 'faculty123');
    
    assert(facultyLoginRes.status === 200, 'Faculty login returns 200 OK');
    assert(facultyLoginRes.body.token !== undefined, 'Faculty login returns a session token');
    assert(facultyLoginRes.body.user.role === 'Read-Only', 'Faculty user profile has "Read-Only" role');
    
    const facultyToken = facultyLoginRes.body.token;

    // -------------------------------------------------------------
    // TEST 3: Login with Invalid Credentials
    // -------------------------------------------------------------
    console.log('\nTesting Invalid Authentication...');
    const invalidLoginRes = await request('/api/login', 'POST', {
      email: 'admin@simhub.local',
      password: 'wrongpassword'
    });
    assert(invalidLoginRes.status === 401, 'Invalid login is rejected with 401 Unauthorized');

    // -------------------------------------------------------------
    // TEST 4: Fetch Scenarios (Admin)
    // -------------------------------------------------------------
    console.log('\nTesting Scenario Retrieval (Admin)...');
    const getScenariosRes = await request('/api/scenarios', 'GET', null, adminToken);
    assert(getScenariosRes.status === 200, 'Retrieving scenarios returns 200 OK');
    assert(Array.isArray(getScenariosRes.body), 'Scenarios list is an array');
    assert(getScenariosRes.body.length > 0, 'Scenarios array is pre-seeded with Sam Phillips scenario');
    assert(getScenariosRes.body.some(s => s.code === 'UHB-UG-PE-01'), 'Sam Phillips scenario code exists in lists');

    // -------------------------------------------------------------
    // TEST 5: Create Scenario (Admin - Full CRUD)
    // -------------------------------------------------------------
    console.log('\nTesting Scenario Creation (Admin)...');
    const newScenario = {
      id: 'scenario_qa_test',
      code: 'QA-TEST-01',
      title: 'QA Test Emergency Scenario',
      version: '1.0',
      lastReviewed: '27/05/2026',
      nextReviewDue: '27/05/2029',
      overview: {
        summary: 'A test case designed for programmatic verification.',
        targetLearners: 'QA Engineers',
        modality: 'Virtual Simulation',
        duration: 10,
        debriefDuration: 15,
        totalSessionTime: 30
      }
    };

    const createRes = await request('/api/scenarios', 'POST', newScenario, adminToken);
    assert(createRes.status === 201 || createRes.status === 200, 'Creating scenario returns successful status (201 Created)');
    assert(createRes.body.code === 'QA-TEST-01', 'Created scenario code matches payload');

    // -------------------------------------------------------------
    // TEST 6: Fetch Newly Created Scenario Detail
    // -------------------------------------------------------------
    console.log('\nTesting Scenario Fetch Details...');
    const detailRes = await request('/api/scenarios/scenario_qa_test', 'GET', null, adminToken);
    assert(detailRes.status === 200, 'Fetching specific scenario returns 200 OK');
    assert(detailRes.body.title === 'QA Test Emergency Scenario', 'Fetched scenario title matches');

    // -------------------------------------------------------------
    // TEST 7: Edit Scenario (Admin - Update)
    // -------------------------------------------------------------
    console.log('\nTesting Scenario Update (Admin)...');
    const updatedScenario = {
      ...detailRes.body,
      title: 'QA Test Emergency Scenario (UPDATED)',
      overview: {
        ...detailRes.body.overview,
        duration: 20 // Change duration
      }
    };

    const updateRes = await request('/api/scenarios/scenario_qa_test', 'PUT', updatedScenario, adminToken);
    assert(updateRes.status === 200, 'Updating scenario returns 200 OK');
    assert(updateRes.body.title === 'QA Test Emergency Scenario (UPDATED)', 'Updated title matches');
    assert(updateRes.body.overview.duration === 20, 'Updated duration matches');

    // Verify it is persistent
    const verifyUpdateRes = await request('/api/scenarios/scenario_qa_test', 'GET', null, adminToken);
    assert(verifyUpdateRes.body.title === 'QA Test Emergency Scenario (UPDATED)', 'Persistence check: Updated title matches');

    // -------------------------------------------------------------
    // TEST 8: Role Protection (Faculty attempting CRUD edits)
    // -------------------------------------------------------------
    console.log('\nTesting Role Restrictions (Faculty)...');
    // Attempt Create
    const facultyCreateRes = await request('/api/scenarios', 'POST', {
      id: 'scenario_faculty_hack',
      code: 'HACK-01',
      title: 'Should fail'
    }, facultyToken);
    assert(facultyCreateRes.status === 403, 'Faculty scenario creation is blocked with 403 Forbidden');

    // Attempt Update
    const facultyUpdateRes = await request('/api/scenarios/scenario_qa_test', 'PUT', {
      ...updatedScenario,
      title: 'Hacked title'
    }, facultyToken);
    assert(facultyUpdateRes.status === 403, 'Faculty scenario update is blocked with 403 Forbidden');

    // Attempt Delete
    const facultyDeleteRes = await request('/api/scenarios/scenario_qa_test', 'DELETE', null, facultyToken);
    assert(facultyDeleteRes.status === 403, 'Faculty scenario deletion is blocked with 403 Forbidden');

    // -------------------------------------------------------------
    // TEST 8b: Scenario files (upload, view, rename, copy, move, delete)
    // -------------------------------------------------------------
    console.log('\nTesting Scenario Files...');
    const filesBase = '/api/scenarios/scenario_qa_test/files';
    const targetId = 'scenario_qa_files_target';
    await request('/api/scenarios', 'POST', { id: targetId, code: 'QA-FILES-02', title: 'QA Files Target' }, adminToken);

    const pdfBytes = Buffer.from('%PDF-1.4\n1 0 obj << /Type /Catalog >> endobj\ntrailer << >>\n%%EOF\n');
    const pngBytes = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8ffff3f0005fe02fea7d6a8350000000049454e44ae426082', 'hex');

    const pdfUp = await uploadFile('scenario_qa_test', pdfBytes, 'Patient notes.pdf', adminToken, 'application/pdf');
    assert(pdfUp.status === 201 && pdfUp.json.type === 'application/pdf', 'Admin can upload a PDF (201, sniffed as PDF)');
    assert(pdfUp.json.name === 'Patient notes.pdf', 'Uploaded file keeps its name');

    const pngUp = await uploadFile('scenario_qa_test', pngBytes, 'chest-xray.pdf', adminToken, 'application/pdf');
    assert(pngUp.status === 201 && pngUp.json.type === 'image/png', 'File type comes from its content, not its name or header');
    assert(pngUp.json.name === 'chest-xray.pdf.png', 'Name is given the extension of its real type');

    const textUp = await uploadFile('scenario_qa_test', Buffer.from('<script>alert(1)</script>'), 'evil.pdf', adminToken, 'application/pdf');
    assert(textUp.status === 415, 'Non-PDF/image content is rejected with 415');

    const svgUp = await uploadFile('scenario_qa_test', Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>'), 'logo.svg', adminToken, 'image/svg+xml');
    assert(svgUp.status === 415, 'SVG uploads are rejected (they can carry script)');

    const facultyUp = await uploadFile('scenario_qa_test', pdfBytes, 'x.pdf', facultyToken, 'application/pdf');
    assert(facultyUp.status === 403, 'Read-Only users cannot upload files');

    const noAuthList = await request(filesBase, 'GET');
    assert(noAuthList.status === 401, 'Listing files requires sign-in');

    const facultyList = await request(filesBase, 'GET', null, facultyToken);
    assert(facultyList.status === 200 && facultyList.body.length === 2, 'Read-Only users can list a scenario\'s files');

    const pdfId = pdfUp.json.id;
    const pngId = pngUp.json.id;
    const download = await rawRequest(`${filesBase}/${pdfId}`, 'GET', null, {}, facultyToken);
    assert(download.status === 200 && download.headers['content-type'] === 'application/pdf', 'Downloading a file returns its stored type');
    assert(download.body.equals(pdfBytes), 'Downloaded bytes match the upload');
    assert(/sandbox/.test(download.headers['content-security-policy'] || ''), 'File responses are served with a sandbox CSP');

    const badId = await rawRequest(`${filesBase}/bad.id`, 'GET', null, {}, adminToken);
    assert(badId.status === 400, 'Malformed file ids are rejected');

    const rename = await request(`${filesBase}/${pdfId}`, 'PATCH', { name: 'Handout' }, adminToken);
    assert(rename.status === 200 && rename.body.name === 'Handout.pdf', 'Rename keeps the real extension');
    const sneakyRename = await request(`${filesBase}/${pdfId}`, 'PATCH', { name: '../../etc/passwd' }, adminToken);
    assert(sneakyRename.status === 200 && !sneakyRename.body.name.includes('/'), 'Path separators are stripped from names');
    await request(`${filesBase}/${pdfId}`, 'PATCH', { name: 'Handout' }, adminToken);
    const facultyRename = await request(`${filesBase}/${pdfId}`, 'PATCH', { name: 'Hacked' }, facultyToken);
    assert(facultyRename.status === 403, 'Read-Only users cannot rename files');

    const dup = await request(`${filesBase}/${pdfId}/transfer`, 'POST', { targetScenarioId: 'scenario_qa_test', mode: 'copy' }, adminToken);
    assert(dup.status === 201 && dup.body.file.name === 'Handout (copy).pdf', 'Copying within a scenario creates a "(copy)" duplicate');

    const move = await request(`${filesBase}/${pngId}/transfer`, 'POST', { targetScenarioId: targetId, mode: 'move' }, adminToken);
    assert(move.status === 201, 'Admin can move a file to another scenario');
    const sourceAfterMove = await request(filesBase, 'GET', null, adminToken);
    const targetAfterMove = await request(`/api/scenarios/${targetId}/files`, 'GET', null, adminToken);
    assert(sourceAfterMove.body.length === 2 && !sourceAfterMove.body.some(f => f.id === pngId), 'Moved file leaves the source scenario');
    assert(targetAfterMove.body.length === 1 && targetAfterMove.body[0].type === 'image/png', 'Moved file arrives in the destination scenario');
    const movedBytes = await rawRequest(`/api/scenarios/${targetId}/files/${targetAfterMove.body[0].id}`, 'GET', null, {}, adminToken);
    assert(movedBytes.body.equals(pngBytes), 'Moved file content is intact');

    const moveSame = await request(`${filesBase}/${pdfId}/transfer`, 'POST', { targetScenarioId: 'scenario_qa_test', mode: 'move' }, adminToken);
    assert(moveSame.status === 400, 'Moving a file into its own scenario is rejected');
    const facultyCopy = await request(`${filesBase}/${pdfId}/transfer`, 'POST', { targetScenarioId: targetId, mode: 'copy' }, facultyToken);
    assert(facultyCopy.status === 403, 'Read-Only users cannot copy files into scenarios');

    const del = await request(`${filesBase}/${dup.body.file.id}`, 'DELETE', null, adminToken);
    const afterDelete = await request(filesBase, 'GET', null, adminToken);
    assert(del.status === 200 && afterDelete.body.length === 1, 'Admin can delete a file');

    // Erasing a scenario from the recycle bin erases its files.
    await request(`/api/scenarios/${targetId}`, 'DELETE', null, adminToken);
    const keptInBin = await request(`/api/recycle-bin/${targetId}/restore`, 'POST', null, adminToken);
    const keptFiles = await request(`/api/scenarios/${targetId}/files`, 'GET', null, adminToken);
    assert(keptInBin.status === 200 && keptFiles.body.length === 1, 'Files survive the recycle bin and come back on restore');
    await request(`/api/scenarios/${targetId}`, 'DELETE', null, adminToken);
    await request(`/api/recycle-bin/${targetId}`, 'DELETE', null, adminToken);
    await request('/api/scenarios', 'POST', { id: targetId, code: 'QA-FILES-02', title: 'QA Files Target' }, adminToken);
    const afterErase = await request(`/api/scenarios/${targetId}/files`, 'GET', null, adminToken);
    assert(afterErase.status === 200 && afterErase.body.length === 0, 'Erasing a scenario permanently removes its files');
    await request(`/api/scenarios/${targetId}`, 'DELETE', null, adminToken);
    await request(`/api/recycle-bin/${targetId}`, 'DELETE', null, adminToken);
    await request(`${filesBase}/${pdfId}`, 'DELETE', null, adminToken);

    // -------------------------------------------------------------
    // TEST 8c: Programme organiser (membership changes, duplicate)
    // -------------------------------------------------------------
    console.log('\nTesting Programme Organiser...');
    const progA = (await request('/api/programmes', 'POST', { id: 'prog_qa_a', name: 'QA Programme A', scenarioIds: [] }, adminToken)).body;
    const progB = (await request('/api/programmes', 'POST', { id: 'prog_qa_b', name: 'QA Programme B', scenarioIds: [] }, adminToken)).body;
    await request('/api/scenarios', 'POST', { id: 'scenario_qa_two', code: 'QA-TWO', title: 'QA Two' }, adminToken);
    const progIds = async (id) => (await request('/api/programmes', 'GET', null, adminToken)).body.find(p => p.id === id).scenarioIds;
    const membership = (body, token = adminToken) => request('/api/programmes/membership', 'POST', body, token);

    const addRes = await membership({ action: 'add', scenarioIds: ['scenario_qa_test', 'scenario_qa_two'], to: progA.id });
    assert(addRes.status === 200 && JSON.stringify(await progIds(progA.id)) === JSON.stringify(['scenario_qa_test', 'scenario_qa_two']), 'Add puts scenarios into a programme in order');

    const reorderRes = await membership({ action: 'move', scenarioIds: ['scenario_qa_two'], from: progA.id, to: progA.id, index: 0 });
    assert(reorderRes.status === 200 && (await progIds(progA.id))[0] === 'scenario_qa_two', 'Move within a programme reorders it');

    const copyRes = await membership({ action: 'copy', scenarioIds: ['scenario_qa_test'], from: progA.id, to: progB.id });
    assert(copyRes.status === 200 && (await progIds(progA.id)).includes('scenario_qa_test') && (await progIds(progB.id)).includes('scenario_qa_test'), 'Copy leaves the scenario in both programmes');

    const copyAgain = await membership({ action: 'copy', scenarioIds: ['scenario_qa_test'], from: progA.id, to: progB.id });
    assert(copyAgain.status === 200 && (await progIds(progB.id)).filter(id => id === 'scenario_qa_test').length === 1, 'Copying again never duplicates an entry');

    const moveRes = await membership({ action: 'move', scenarioIds: ['scenario_qa_two'], from: progA.id, to: progB.id, index: 0 });
    assert(moveRes.status === 200 && !(await progIds(progA.id)).includes('scenario_qa_two') && (await progIds(progB.id))[0] === 'scenario_qa_two', 'Move takes a scenario out of one programme and into another at a position');
    assert(Array.isArray(moveRes.body.programmes) && moveRes.body.programmes.length === 2, 'Membership changes return every programme they touched');

    const removeRes = await membership({ action: 'remove', scenarioIds: ['scenario_qa_test'], from: progB.id });
    assert(removeRes.status === 200 && !(await progIds(progB.id)).includes('scenario_qa_test'), 'Remove takes a scenario out of a programme');

    const badAction = await membership({ action: 'teleport', scenarioIds: ['scenario_qa_test'], to: progA.id });
    const ghost = await membership({ action: 'add', scenarioIds: ['scenario_does_not_exist'], to: progA.id });
    const noProg = await membership({ action: 'add', scenarioIds: ['scenario_qa_test'], to: 'prog_missing' });
    assert(badAction.status === 400 && ghost.status === 404 && noProg.status === 404, 'Unknown actions, scenarios and programmes are rejected');

    const facultyMembership = await membership({ action: 'add', scenarioIds: ['scenario_qa_test'], to: progB.id }, facultyToken);
    assert(facultyMembership.status === 403, 'Only Admins can change programme membership');

    await uploadFile('scenario_qa_test', pdfBytes, 'Dup source.pdf', adminToken, 'application/pdf');
    const dupRes = await request('/api/scenarios/scenario_qa_test/duplicate', 'POST', { programmeId: progB.id }, adminToken);
    const dupId = dupRes.body.id;
    assert(dupRes.status === 201 && dupId !== 'scenario_qa_test' && dupRes.body.title.endsWith('(copy)') && dupRes.body.code.endsWith('-COPY'), 'Duplicate creates a new scenario marked as a copy');
    assert((await progIds(progB.id)).includes(dupId), 'Duplicate can go straight into a programme');
    const dupFiles = await request(`/api/scenarios/${dupId}/files`, 'GET', null, adminToken);
    assert(dupFiles.body.some(f => f.name === 'Dup source.pdf'), 'Duplicate carries copies of the attached files');
    await request(`/api/scenarios/${dupId}/files/${dupFiles.body[0].id}`, 'DELETE', null, adminToken);
    const srcFiles = await request('/api/scenarios/scenario_qa_test/files', 'GET', null, adminToken);
    assert(srcFiles.body.some(f => f.name === 'Dup source.pdf'), 'Duplicate files are independent of the original');
    const facultyDup = await request('/api/scenarios/scenario_qa_test/duplicate', 'POST', {}, facultyToken);
    assert(facultyDup.status === 403, 'Only Admins can duplicate scenarios');

    for (const f of srcFiles.body) await request(`/api/scenarios/scenario_qa_test/files/${f.id}`, 'DELETE', null, adminToken);
    for (const id of [dupId, 'scenario_qa_two']) {
      await request(`/api/scenarios/${id}`, 'DELETE', null, adminToken);
      await request(`/api/recycle-bin/${id}`, 'DELETE', null, adminToken);
    }
    await request(`/api/programmes/${progA.id}`, 'DELETE', null, adminToken);
    await request(`/api/programmes/${progB.id}`, 'DELETE', null, adminToken);

    // -------------------------------------------------------------
    // TEST 9: Delete Scenario (Admin)
    // -------------------------------------------------------------
    console.log('\nTesting Scenario Deletion (Admin)...');
    const deleteRes = await request('/api/scenarios/scenario_qa_test', 'DELETE', null, adminToken);
    assert(deleteRes.status === 200, 'Deleting scenario returns 200 OK');
    assert(deleteRes.body.success === true, 'Delete response body reports success');

    // Verify deletion
    const verifyDeleteRes = await request('/api/scenarios/scenario_qa_test', 'GET', null, adminToken);
    assert(verifyDeleteRes.status === 404, 'Persistence check: Deleted scenario returns 404 Not Found');

    // -------------------------------------------------------------
    // TEST 10: Export Backups (Admin)
    // -------------------------------------------------------------
    console.log('\nTesting Backup Export (Admin)...');
    const exportAdminRes = await request('/api/backup/export', 'GET', null, adminToken);
    assert(exportAdminRes.status === 200, 'Exporting backups returns 200 OK');
    assert(exportAdminRes.body.source === 'SimHub', 'Exported backup reports correct source');
    assert(Array.isArray(exportAdminRes.body.scenarios), 'Exported backup contains a scenarios array');
    assert(exportAdminRes.body.scenarios.length > 0, 'Exported backup contains at least one scenario');
    assert(exportAdminRes.body.scenarios.some(s => s.id === 'scenario_sam_phillips'), 'Exported backup has Sam Phillips scenario');

    // Save the backup for the import test
    const backupPayload = exportAdminRes.body;

    // -------------------------------------------------------------
    // TEST 11: Export Backups (Faculty - Blocked)
    // -------------------------------------------------------------
    console.log('\nTesting Backup Export Role Restrictions (Faculty)...');
    const exportFacultyRes = await request('/api/backup/export', 'GET', null, facultyToken);
    assert(exportFacultyRes.status === 403, 'Faculty backup export is blocked with 403 Forbidden');

    // -------------------------------------------------------------
    // TEST 12: Import Backups (Faculty - Blocked)
    // -------------------------------------------------------------
    console.log('\nTesting Backup Import Role Restrictions (Faculty)...');
    const importFacultyRes = await request('/api/backup/import', 'POST', backupPayload, facultyToken);
    assert(importFacultyRes.status === 403, 'Faculty backup import is blocked with 403 Forbidden');

    // -------------------------------------------------------------
    // TEST 13: Import Backups (Admin)
    // -------------------------------------------------------------
    console.log('\nTesting Backup Import (Admin)...');
    
    // Add a unique scenario to the backup payload to test import persistence
    const testImportScenario = {
      id: 'scenario_imported_test',
      code: 'IMPORT-TEST-01',
      title: 'Imported Test Scenario',
      version: '1.2',
      lastReviewed: '29/05/2026',
      nextReviewDue: '29/05/2029',
      overview: {
        summary: 'A programmatic scenario to verify backup imports.',
        targetLearners: 'System Admins',
        modality: 'Unit Test',
        duration: 5,
        debriefDuration: 10,
        totalSessionTime: 15
      }
    };
    
    const modifiedBackupPayload = {
      ...backupPayload,
      scenarios: [...backupPayload.scenarios, testImportScenario]
    };

    const importAdminRes = await request('/api/backup/import', 'POST', modifiedBackupPayload, adminToken);
    assert(importAdminRes.status === 200, 'Importing backup returns 200 OK');
    assert(importAdminRes.body.success === true, 'Import reports success');
    assert(importAdminRes.body.count > 1, 'Import reports that multiple scenarios were imported');

    // Verify imported scenario is readable from endpoints
    const verifyImportRes = await request('/api/scenarios/scenario_imported_test', 'GET', null, adminToken);
    assert(verifyImportRes.status === 200, 'Fetching newly imported scenario returns 200 OK');
    assert(verifyImportRes.body.title === 'Imported Test Scenario', 'Imported scenario details match database exactly');

    // Clean up: delete imported test scenario
    await request('/api/scenarios/scenario_imported_test', 'DELETE', null, adminToken);
    await request('/api/recycle-bin/scenario_imported_test', 'DELETE', null, adminToken);

    // -------------------------------------------------------------
    // SUMMARY OF INTEGRATION TEST
    // -------------------------------------------------------------
    console.log('\n=== QA INTEGRATION TEST COMPLETE ===');
    console.log(`Total tests run: ${testCount}`);
    console.log(`Passed: ${passCount} / ${testCount}`);
    
    if (passCount === testCount) {
      console.log('\n🎉 ALL TESTS PASSED SUCCESSFULLY!');
      process.exit(0);
    } else {
      console.error('\n⚠️ SOME TESTS FAILED! PLEASE CHECK BUGS.');
      process.exit(1);
    }

  } catch (err) {
    console.error('QA Test execution crashed:', err);
    process.exit(1);
  }
}

runTests();
