const http = require('http');
const { ensureRotatedLogin } = require('./dev-helpers');

const PORT = process.env.PORT || 3000;

// Everything the readiness check needs: the template's governance block and
// overview (see READY_FIELDS in public/js/rules.js).
const READY_FIELDS = {
  version: '1.0',
  lastReviewed: '2026-05-27',
  nextReviewDue: '2029-05-27',
  authors: 'QA Author, Educator',
  clinicalReviewer: 'QA Clinician, signed off 2026-05-27',
  educationalReviewer: 'QA Educator, signed off 2026-05-27',
  overview: { summary: 'A QA scenario.', targetLearners: 'QA learners', duration: 10, debriefDuration: 15, totalSessionTime: 30 }
};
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
        duration: 20, // Change duration
        totalSessionTime: 40 // and keep the session long enough for it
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
    const progA = (await request('/api/programmes?replace=true', 'POST', { id: 'prog_qa_a', name: 'QA Programme A', scenarioIds: [] }, adminToken)).body;
    const progB = (await request('/api/programmes?replace=true', 'POST', { id: 'prog_qa_b', name: 'QA Programme B', scenarioIds: [] }, adminToken)).body;
    const progDup = await request('/api/programmes', 'POST', { id: 'prog_qa_a', name: 'Overwrite attempt', scenarioIds: [] }, adminToken);
    assert(progDup.status === 409, 'Creating a programme with an existing id is refused without ?replace=true');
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
    assert(facultyDup.status === 403, 'Read-Only users cannot duplicate scenarios');

    for (const f of srcFiles.body) await request(`/api/scenarios/scenario_qa_test/files/${f.id}`, 'DELETE', null, adminToken);
    for (const id of [dupId, 'scenario_qa_two']) {
      await request(`/api/scenarios/${id}`, 'DELETE', null, adminToken);
      await request(`/api/recycle-bin/${id}`, 'DELETE', null, adminToken);
    }
    await request(`/api/programmes/${progA.id}`, 'DELETE', null, adminToken);
    await request(`/api/programmes/${progB.id}`, 'DELETE', null, adminToken);

    // -------------------------------------------------------------
    // TEST 8c: Session checklists (everyone reads, Admins edit)
    // -------------------------------------------------------------
    console.log('\nTesting Session Checklists...');
    await request('/api/checklists', 'DELETE', null, adminToken); // start from the defaults
    const clFaculty = await request('/api/checklists', 'GET', null, facultyToken);
    assert(clFaculty.status === 200 && clFaculty.body.lists?.length === 2 && clFaculty.body.custom === false,
      'Read-Only users can read the checklists (the two built-in ones)');
    const clLists = clFaculty.body.lists;
    const clFacultyPut = await request('/api/checklists', 'PUT', { lists: clLists, baseUpdatedAt: null }, facultyToken);
    assert(clFacultyPut.status === 403, 'Read-Only users cannot edit the checklists');
    const clFacultyReset = await request('/api/checklists', 'DELETE', null, facultyToken);
    assert(clFacultyReset.status === 403, 'Read-Only users cannot restore the checklists');

    const clBad = await request('/api/checklists', 'PUT', { lists: [], baseUpdatedAt: null }, adminToken);
    assert(clBad.status === 400 && /at least one/.test(clBad.body.error), 'An empty set of checklists is refused with a reason');

    const clEdited = structuredClone(clLists);
    clEdited[0].groups[0].items.push({ text: '  Is the  oxygen   supply on? ', details: ['Wall O2', ''] });
    const clSave = await request('/api/checklists', 'PUT', { lists: clEdited, baseUpdatedAt: null }, adminToken);
    const clAdded = clSave.body.lists?.[0].groups[0].items.at(-1);
    assert(clSave.status === 200 && clSave.body.custom === true && clSave.body.updatedAt && clSave.body.updatedBy,
      'An Admin saves an edit, and who and when are recorded');
    assert(clAdded?.text === 'Is the oxygen supply on?' && clAdded.details.length === 1 && /^q-/.test(clAdded.id),
      'A new question is tidied and given an id');
    const clStale = await request('/api/checklists', 'PUT', { lists: clLists, baseUpdatedAt: null }, adminToken);
    assert(clStale.status === 409 && clStale.body.conflict === true, 'A save from an out-of-date copy is refused, not lost');
    const clRead = await request('/api/checklists', 'GET', null, facultyToken);
    assert(clRead.body.lists[0].groups[0].items.at(-1).text === 'Is the oxygen supply on?', 'Everyone sees the saved edit');
    const clReset = await request('/api/checklists', 'DELETE', null, adminToken);
    assert(clReset.status === 200 && clReset.body.custom === false && clReset.body.lists[0].groups[0].items.length === 8,
      'Restoring brings back the original wording');

    // -------------------------------------------------------------
    // TEST 8d: Schema, validation, API keys and drafts
    // -------------------------------------------------------------
    console.log('\nTesting Schema, API Keys and Drafts...');
    const schemaRes = await request('/api/schema/scenario', 'GET', null, adminToken);
    assert(schemaRes.status === 200 && schemaRes.body.properties?.overview?.properties?.summary?.description, 'Schema endpoint describes every field');

    const badScenario = { code: 'BAD', title: 'Bad', overview: { duration: '15 minutes', summry: 'typo' }, progression: [{ vitals: { hr: 110 } }] };
    const validateBad = await request('/api/scenarios/validate', 'POST', badScenario, adminToken);
    const badPaths = (validateBad.body.errors || []).map(e => e.path);
    assert(validateBad.body.valid === false && badPaths.includes('overview.duration') && badPaths.includes('overview.summry') && badPaths.includes('progression[0].vitals.hr'), 'Validation names each wrong field by path');
    const validateGood = await request('/api/scenarios/validate', 'POST', { code: 'OK', title: 'Fine', overview: { duration: 15 } }, adminToken);
    assert(validateGood.body.valid === true, 'A well-formed scenario validates');
    const createBad = await request('/api/scenarios', 'POST', badScenario, adminToken);
    assert(createBad.status === 400 && Array.isArray(createBad.body.errors), 'Invalid scenarios are refused on create with field errors');

    const facultyKeyAttempt = await request('/api/api-keys', 'POST', { email: 'admin@simhub.local', name: 'x' }, facultyToken);
    assert(facultyKeyAttempt.status === 403, 'Only Admins can create API keys');
    const keyRes = await request('/api/api-keys', 'POST', { email: 'admin@simhub.local', name: 'QA agent key' }, adminToken);
    const apiKey = keyRes.body.key;
    assert(keyRes.status === 201 && /^shk_/.test(apiKey || ''), 'Admin can create an API key, shown once');
    const keyList = await request('/api/api-keys', 'GET', null, adminToken);
    assert(keyList.body.some(k => k.id === keyRes.body.id) && keyList.body.every(k => !k.key && !k.hash), 'Key listings never include the key or its hash');

    assert((await request('/api/scenarios', 'GET', null, apiKey)).status === 200, 'An API key can list scenarios');
    assert((await request('/api/users', 'GET', null, apiKey)).status === 403, 'An API key cannot reach user administration');
    assert((await request('/api/backup/export', 'GET', null, apiKey)).status === 403, 'An API key cannot export backups');
    assert((await request('/api/scenarios/scenario_qa_test', 'DELETE', null, apiKey)).status === 403, 'An API key can never delete');

    const draftProg = (await request('/api/programmes?replace=true', 'POST', { id: 'prog_qa_drafts', name: 'QA Drafts', scenarioIds: [] }, adminToken)).body;
    const draftRes = await request('/api/scenarios', 'POST', {
      id: 'scenario_should_be_ignored', code: 'QA-DRAFT', title: 'QA Draft from an agent', version: '0.1',
      overview: { summary: 'Drafted by an agent.', duration: 15 }, programmeId: draftProg.id
    }, apiKey);
    const draftId = draftRes.body.id;
    assert(draftRes.status === 201 && draftRes.body.review?.status === 'draft' && draftRes.body.review?.apiKeyName === 'QA agent key', 'Scenarios created by API key arrive as drafts, with the key recorded');
    assert(draftId && draftId !== 'scenario_should_be_ignored', 'API-created scenarios get a fresh server id');
    assert(/API key/.test(draftRes.body.versionHistory?.slice(-1)[0]?.author || ''), 'Version history records the API key');
    assert(!(await progIds(draftProg.id)).includes(draftId), 'A draft does not join its intended programme yet');

    const facultyScenarios = await request('/api/scenarios', 'GET', null, facultyToken);
    assert(!facultyScenarios.body.some(s => s.id === draftId), 'Read-Only users do not see drafts in lists');
    assert((await request(`/api/scenarios/${draftId}`, 'GET', null, facultyToken)).status === 404, 'Read-Only users cannot open drafts');
    assert((await request('/api/scenarios', 'GET', null, adminToken)).body.find(s => s.id === draftId)?.status === 'draft', 'Admins see drafts flagged as drafts');

    const draftJoin = await membership({ action: 'add', scenarioIds: [draftId], to: draftProg.id });
    assert(draftJoin.status === 409, 'Drafts cannot be added to a programme');

    const draftUpdate = await request(`/api/scenarios/${draftId}`, 'PUT', { ...draftRes.body, title: 'QA Draft (revised)', review: { status: 'approved' } }, apiKey);
    assert(draftUpdate.status === 200 && draftUpdate.body.review.status === 'draft', 'API keys can revise drafts but cannot approve them by editing');
    assert((await request(`/api/scenarios/${draftId}/approve`, 'POST', null, apiKey)).status === 403, 'API keys cannot approve drafts');

    const approveEarly = await request(`/api/scenarios/${draftId}/approve`, 'POST', null, adminToken);
    assert(approveEarly.status === 409 && (approveEarly.body.missing || []).some(m => m.path === 'clinicalReviewer'), 'A draft missing governance details cannot be approved, and the reply lists what is missing');
    const draftCompleted = await request(`/api/scenarios/${draftId}`, 'PUT', {
      ...draftUpdate.body, ...READY_FIELDS
    }, apiKey);
    assert(draftCompleted.status === 200, 'API keys can complete a draft\'s governance details');
    const approve = await request(`/api/scenarios/${draftId}/approve`, 'POST', null, adminToken);
    assert(approve.status === 200 && approve.body.review.status === 'approved' && approve.body.review.approvedBy, 'A signed-in Admin can approve a complete draft');
    assert((await progIds(draftProg.id)).includes(draftId), 'Approval adds the scenario to its intended programme');
    const keyEditApproved = await request(`/api/scenarios/${draftId}`, 'PUT', { ...approve.body, title: 'Changed by agent' }, apiKey);
    assert(keyEditApproved.status === 403, 'API keys cannot change approved scenarios');
    const keyUploadApproved = await uploadFile(draftId, pdfBytes, 'x.pdf', apiKey, 'application/pdf');
    assert(keyUploadApproved.status === 403, 'API keys cannot attach files to approved scenarios');

    const webEdit = await request(`/api/scenarios/${draftId}`, 'PUT', { code: 'QA-DRAFT', title: 'Edited in SimHub' }, adminToken);
    assert(webEdit.status === 200 && webEdit.body.review?.status === 'approved', 'Editing in SimHub keeps the review record');

    const readOnlyKey = (await request('/api/api-keys', 'POST', { email: 'faculty@simhub.local', name: 'QA read-only key' }, adminToken)).body;
    assert((await request('/api/scenarios', 'POST', { code: 'RO', title: 'Nope' }, readOnlyKey.key)).status === 403, 'A Read-Only user\'s key cannot create scenarios');

    await request(`/api/api-keys/${keyRes.body.id}`, 'DELETE', null, adminToken);
    await request(`/api/api-keys/${readOnlyKey.id}`, 'DELETE', null, adminToken);
    assert((await request('/api/scenarios', 'GET', null, apiKey)).status === 401, 'A revoked key stops working immediately');

    await request(`/api/scenarios/${draftId}`, 'DELETE', null, adminToken);
    await request(`/api/recycle-bin/${draftId}`, 'DELETE', null, adminToken);
    await request(`/api/programmes/${draftProg.id}`, 'DELETE', null, adminToken);

    // -------------------------------------------------------------
    // TEST 8d2: Timings, review dates, readiness and editor drafts
    // -------------------------------------------------------------
    console.log('\nTesting Validation Rules, Dates and Readiness...');
    const created = [];
    const make = async (body, token = adminToken) => {
      const res = await request('/api/scenarios', 'POST', body, token);
      if (res.body?.id) created.push(res.body.id);
      return res;
    };

    const negative = await make({ code: 'QA-NEG', title: 'Negative', overview: { duration: -5 } });
    assert(negative.status === 400 && negative.body.errors?.[0]?.path === 'overview.duration', 'A negative run time is refused and the field is named');
    assert(/Scenario run time/.test(negative.body.error) && !/schema|GET \//i.test(negative.body.error), 'Validation messages are plain language, without API instructions');

    const shortSession = await make({ code: 'QA-SHORT', title: 'Short', overview: { duration: 15, debriefDuration: 30, totalSessionTime: 5 }, prebrief: { duration: 10 } });
    const shortErr = (shortSession.body.errors || []).find(e => e.path === 'overview.totalSessionTime');
    assert(shortSession.status === 400 && shortErr && /55/.test(shortErr.message), 'A total session shorter than scenario + debrief + prebrief is refused, saying the minimum');
    const exactSession = await make({ code: 'QA-EXACT', title: 'Exact', overview: { duration: 15, debriefDuration: 30, totalSessionTime: 55 }, prebrief: { duration: 10 } });
    assert(exactSession.status === 201, 'A total session that covers every part saves');
    const validateShort = await request('/api/scenarios/validate', 'POST', { code: 'V', title: 'V', overview: { duration: 15, debriefDuration: 30, totalSessionTime: 20 } }, adminToken);
    assert(validateShort.body.valid === false, 'The validate endpoint applies the timing rule too');

    const badDate = await make({ code: 'QA-BADDATE', title: 'Bad date', lastReviewed: '31/02/2026' });
    assert(badDate.status === 400 && badDate.body.errors?.some(e => e.path === 'lastReviewed'), 'An impossible date is refused');
    const reversed = await make({ code: 'QA-REV', title: 'Reversed', lastReviewed: '2026-10-10', nextReviewDue: '2026-10-09' });
    assert(reversed.status === 400 && reversed.body.errors?.some(e => e.path === 'nextReviewDue'), 'A review due date before the last review is refused');
    const dmy = await make({ code: 'QA-DMY', title: 'Day-first', lastReviewed: '09/10/2026', nextReviewDue: '10/10/2026' });
    assert(dmy.status === 201 && dmy.body.lastReviewed === '2026-10-09' && dmy.body.nextReviewDue === '2026-10-10', 'Day-first dates are stored as YYYY-MM-DD');
    const iso = await make({ code: 'QA-ISO', title: 'ISO', lastReviewed: '2026-10-09', nextReviewDue: '2026-10-10' });
    const listed = (await request('/api/scenarios', 'GET', null, adminToken)).body;
    const dmyRow = listed.find(s => s.id === dmy.body.id), isoRow = listed.find(s => s.id === iso.body.id);
    assert(dmyRow && isoRow && dmyRow.nextReviewDue === isoRow.nextReviewDue, 'Equivalent dates in either format end up identical');
    assert(typeof dmyRow.sessionTime === 'number' && Array.isArray(dmyRow.missing), 'Scenario lists carry session time and what is missing for readiness');
    assert(isoRow.state === 'incomplete', 'A saved scenario without its governance details is listed as incomplete, not ready');

    const asDraft = await make({ code: 'QA-ED-DRAFT', title: 'Editor draft', saveAs: 'draft' });
    assert(asDraft.status === 201 && asDraft.body.review?.status === 'draft' && asDraft.body.review?.createdVia === 'editor', 'The editor can save a scenario as a draft');
    assert(!(await request('/api/scenarios', 'GET', null, facultyToken)).body.some(s => s.id === asDraft.body.id), 'Editor drafts are hidden from Read-Only users');
    const readyTooSoon = await make({ code: 'QA-NOTREADY', title: 'Not ready', saveAs: 'ready' });
    assert(readyTooSoon.status === 409 && readyTooSoon.body.missing?.some(m => m.path === 'educationalReviewer'), 'Marking an incomplete scenario ready is refused with the missing details');
    const readyNow = await make({ code: 'QA-READY', title: 'Ready', saveAs: 'ready', ...READY_FIELDS });
    assert(readyNow.status === 201 && readyNow.body.review?.status === 'approved', 'A complete scenario can be saved and marked ready');
    assert((await request('/api/scenarios', 'GET', null, adminToken)).body.find(s => s.id === readyNow.body.id)?.state === 'ready', 'A complete, approved scenario is listed as ready');

    // An Editor's draft waits outside its programme, stays editable by them,
    // and joins the programme when they mark it ready.
    const edProg = (await request('/api/programmes?replace=true', 'POST', { id: 'prog_qa_editor', name: 'QA Editor programme', scenarioIds: [] }, adminToken)).body;
    await request('/api/users', 'POST', { email: 'qa.editor@simhub.local', name: 'QA Editor', role: 'Editor', password: 'QaEditor123!', programmeIds: [edProg.id] }, adminToken);
    const edLogin = await ensureRotatedLogin(BASE_URL, 'qa.editor@simhub.local', 'QaEditor123!');
    const editorToken = edLogin.body?.token;
    const edDraft = await make({ code: 'QA-ED', title: 'Editor-owned draft', saveAs: 'draft', programmeId: edProg.id }, editorToken);
    assert(edDraft.status === 201 && !(await progIds(edProg.id)).includes(edDraft.body.id), 'An Editor\'s draft does not join the programme yet');
    const edRevise = await request(`/api/scenarios/${edDraft.body.id}`, 'PUT', { ...edDraft.body, title: 'Editor-owned draft (revised)', saveAs: 'draft' }, editorToken);
    assert(edRevise.status === 200 && edRevise.body.review?.status === 'draft', 'The Editor can keep working on their draft');
    const edReady = await request(`/api/scenarios/${edDraft.body.id}`, 'PUT', { ...edRevise.body, ...READY_FIELDS, saveAs: 'ready' }, editorToken);
    assert(edReady.status === 200 && edReady.body.review?.status === 'approved' && (await progIds(edProg.id)).includes(edDraft.body.id), 'Marking the draft ready approves it and adds it to the programme');

    // ASPiH review states: explicit states saved with a matching legacy
    // status; older records (status only) stored exactly as sent.
    const CORE = 'Core values (safety, EDI, sustainability, excellence)';
    const withStates = await make({ code: 'QA-ASPIH', title: 'ASPiH states', aspihMapping: [
      { domain: CORE, coveredBy: 'Fictional evidence', assessment: 'needs-work', status: true },
      { domain: 'Local standard', coveredBy: '', assessment: 'met' }
    ] });
    assert(withStates.status === 201 && withStates.body.aspihMapping[0].status === false && withStates.body.aspihMapping[1].status === true, 'An ASPiH assessment is saved with a matching status');
    const legacyAspih = [{ domain: CORE, coveredBy: 'Addresses requirements in relevant scenario protocols.', status: true }, { domain: 'Local standard', coveredBy: 'x', status: false }];
    const legacyRec = await make({ code: 'QA-ASPIH-OLD', title: 'Older ASPiH record', aspihMapping: legacyAspih, overview: { duration: 15, debriefDuration: 30, totalSessionTime: 60 }, prebrief: { duration: 10 } });
    assert(legacyRec.status === 201 && JSON.stringify(legacyRec.body.aspihMapping) === JSON.stringify(legacyAspih), 'Older ASPiH records (Met tick box only) are stored unchanged');
    assert(legacyRec.body.overview.totalSessionTime === 60, 'A total longer than its parts is kept (setup / transition time)');
    const legacyResave = await request(`/api/scenarios/${legacyRec.body.id}`, 'PUT', legacyRec.body, adminToken);
    assert(legacyResave.status === 200 && JSON.stringify(legacyResave.body.aspihMapping) === JSON.stringify(legacyAspih), 'Re-saving an older record keeps its ASPiH statuses and evidence');
    const badState = await make({ code: 'QA-ASPIH-BAD', title: 'Bad state', aspihMapping: [{ domain: CORE, assessment: 'sort of' }] });
    assert(badState.status === 400 && badState.body.errors?.some(e => /aspihMapping\[0\]\.assessment/.test(e.path)), 'An unknown ASPiH state is refused and named');
    const schemaAspih = schemaRes.body.properties.aspihMapping.items.properties.assessment;
    assert(Array.isArray(schemaAspih?.enum) && schemaAspih.enum.includes('not-reviewed'), 'The schema publishes the ASPiH review states');

    // Reviews: written date, recording reviews (one or many), moving due
    // dates, review history, bulk rename and copying with options.
    {
      console.log('\nTesting Reviews...');
      const today = new Date();
      const todayStr = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
      const rvA = await make({ code: 'QA-RV-A', title: 'QA Review Alpha sepsis', ...READY_FIELDS, lastReviewed: '2024-01-10', nextReviewDue: '2025-01-10' });
      const rvB = await make({ code: 'QA-RV-B', title: 'QA Review Beta sepsis', ...READY_FIELDS });
      assert(rvA.status === 201 && /^\d{4}-\d{2}-\d{2}T/.test(rvA.body.createdAt || ''), 'A new scenario records when it was created');
      const forged = await make({ code: 'QA-RV-F', title: 'Forged history', createdAt: '1999-01-01T00:00:00Z', reviewLog: [{ type: 'review', reviewer: 'Nobody' }] });
      assert(forged.status === 201 && forged.body.createdAt !== '1999-01-01T00:00:00Z' && !forged.body.reviewLog, 'createdAt and reviewLog are server-owned and never taken from a request');
      const rvRow = (await request('/api/scenarios', 'GET', null, adminToken)).body.find(s => s.id === rvA.body.id);
      assert(rvRow && rvRow.written?.source === 'created' && rvRow.written.iso === todayStr && 'lastReviewedBy' in rvRow && rvRow.reviewCount === 0, 'The list carries the written date, reviewer and review count');

      const review = { ids: [rvA.body.id, rvB.body.id], date: todayStr, reviewer: 'Dr QA Reviewer, ED consultant', outcome: 'minor-updates', notes: 'Updated to the 2026 guideline.', nextReviewDue: '2030-01-01' };
      const recorded = await request('/api/scenarios/reviews', 'POST', review, adminToken);
      assert(recorded.status === 200 && recorded.body.updated === 2, 'A review can be recorded for several scenarios at once');
      const afterReview = (await request(`/api/scenarios/${rvA.body.id}`, 'GET', null, adminToken)).body;
      assert(afterReview.lastReviewed === todayStr && afterReview.lastReviewedBy === review.reviewer && afterReview.nextReviewDue === '2030-01-01', 'Recording a review sets the last reviewed date, reviewer and next due date');
      const entry = afterReview.reviewLog?.[0];
      assert(entry && entry.type === 'review' && entry.outcome === 'minor-updates' && entry.previousDue === '2025-01-10' && entry.recordedBy, 'The review is added to the scenario\'s review history with its outcome and the previous due date');
      const rvList = (await request('/api/scenarios', 'GET', null, adminToken)).body.find(s => s.id === rvA.body.id);
      assert(rvList.lastReviewedBy === review.reviewer && rvList.reviewCount === 1 && rvList.lastReview?.outcome === 'minor-updates', 'The list shows who last reviewed it and the latest outcome');

      const future = await request('/api/scenarios/reviews', 'POST', { ...review, date: '2999-01-01', nextReviewDue: '2999-06-01' }, adminToken);
      assert(future.status === 400 && future.body.errors?.some(e => e.path === 'date'), 'A review dated in the future is refused');
      const noReviewer = await request('/api/scenarios/reviews', 'POST', { ...review, reviewer: '  ' }, adminToken);
      assert(noReviewer.status === 400 && noReviewer.body.errors?.some(e => e.path === 'reviewer'), 'A review needs a reviewer');
      const dueBefore = await request('/api/scenarios/reviews', 'POST', { ...review, nextReviewDue: todayStr }, adminToken);
      assert(dueBefore.status === 400 && dueBefore.body.errors?.some(e => e.path === 'nextReviewDue'), 'The next review must come after the review');
      const badOutcome = await request('/api/scenarios/reviews', 'POST', { ...review, outcome: 'meh' }, adminToken);
      assert(badOutcome.status === 400, 'An unknown outcome is refused');
      const missingId = await request('/api/scenarios/reviews', 'POST', { ...review, ids: [rvA.body.id, 'scenario_does_not_exist'] }, adminToken);
      const untouched = (await request(`/api/scenarios/${rvA.body.id}`, 'GET', null, adminToken)).body;
      assert(missingId.status === 404 && untouched.reviewLog.length === 1, 'A bulk review is all-or-nothing: one missing scenario changes none');
      const facultyReview = await request('/api/scenarios/reviews', 'POST', review, facultyToken);
      assert(facultyReview.status === 403, 'Read-Only users cannot record reviews');

      const moved = await request('/api/scenarios/reschedule', 'POST', { ids: [rvB.body.id], nextReviewDue: '2031-03-01', reason: 'Waiting for the new guideline' }, adminToken);
      const afterMove = (await request(`/api/scenarios/${rvB.body.id}`, 'GET', null, adminToken)).body;
      const moveEntry = afterMove.reviewLog?.[afterMove.reviewLog.length - 1];
      assert(moved.status === 200 && afterMove.nextReviewDue === '2031-03-01' && afterMove.lastReviewed === todayStr, 'Changing the due date moves it without recording a review');
      assert(moveEntry?.type === 'rescheduled' && moveEntry.previousDue === '2030-01-01' && moveEntry.reason === 'Waiting for the new guideline', 'The move and its reason go into the review history');
      const pastMove = await request('/api/scenarios/reschedule', 'POST', { ids: [rvB.body.id], nextReviewDue: '2001-01-01' }, adminToken);
      assert(pastMove.status === 400, 'A due date in the past is refused');
      const futureReviewed = await make({ code: 'QA-RV-FUT', title: 'Reviewed ahead', lastReviewed: '2031-06-01', nextReviewDue: '2033-06-01' });
      const beforeLast = await request('/api/scenarios/reschedule', 'POST', { ids: [futureReviewed.body.id], nextReviewDue: '2031-01-01' }, adminToken);
      const keptDue = (await request(`/api/scenarios/${futureReviewed.body.id}`, 'GET', null, adminToken)).body.nextReviewDue;
      assert(beforeLast.status === 400 && beforeLast.body.errors?.[0]?.path === 'nextReviewDue' && keptDue === '2033-06-01', 'A due date before the last review is refused, naming the field');
      const noDate = await request('/api/scenarios/reviews', 'POST', { ...review, date: '' }, adminToken);
      assert(noDate.status === 400 && noDate.body.errors?.some(e => e.path === 'date'), 'A review needs a date');
      const noDue = await request('/api/scenarios/reviews', 'POST', { ...review, nextReviewDue: '' }, adminToken);
      assert(noDue.status === 400 && noDue.body.errors?.some(e => e.path === 'nextReviewDue'), 'A review needs a next due date');
      const older = await request('/api/scenarios/reviews', 'POST', { ...review, ids: [futureReviewed.body.id], date: '2024-02-29', nextReviewDue: '2025-02-28' }, adminToken);
      assert(older.status === 400 && older.body.errors?.[0]?.path === 'date' && (await request(`/api/scenarios/${futureReviewed.body.id}`, 'GET', null, adminToken)).body.lastReviewed === '2031-06-01', 'A review older than the last one is refused, so the last-reviewed date never goes backwards');
      const unreviewed = await make({ code: 'QA-RV-OLD', title: 'Never reviewed' });
      const historic = await request('/api/scenarios/reviews', 'POST', { ...review, ids: [unreviewed.body.id], date: '2024-02-29', nextReviewDue: '2025-02-28' }, adminToken);
      assert(historic.status === 200 && historic.body.scenarios[0].nextReviewDue === '2025-02-28', 'A historical review can set a due date that has already passed');

      // The editor: a new last-reviewed date is logged; every edit keeps the history.
      const edited = await request(`/api/scenarios/${rvB.body.id}`, 'PUT', { ...afterMove, createdAt: undefined, reviewLog: undefined, title: 'QA Review Beta sepsis (edited)' }, adminToken);
      assert(edited.status === 200 && edited.body.reviewLog?.length === 2 && edited.body.createdAt === rvB.body.createdAt, 'Editing a scenario keeps its creation date and review history');
      const typedReview = await request(`/api/scenarios/${rvB.body.id}`, 'PUT', { ...edited.body, lastReviewed: '2026-01-02', lastReviewedBy: 'Typed In Editor', nextReviewDue: '2028-01-02' }, adminToken);
      const typedEntry = typedReview.body.reviewLog?.[typedReview.body.reviewLog.length - 1];
      assert(typedReview.status === 200 && typedEntry?.via === 'editor' && typedEntry.reviewer === 'Typed In Editor' && typedEntry.date === '2026-01-02', 'A new last-reviewed date saved in the editor is added to the history');

      // Bulk rename
      const renamed = await request('/api/scenarios/rename', 'POST', { changes: [{ id: rvA.body.id, title: 'QA Review Alpha  septic shock ' }, { id: rvB.body.id, code: 'QA-RV-B2' }] }, adminToken);
      const rA = (await request(`/api/scenarios/${rvA.body.id}`, 'GET', null, adminToken)).body;
      const rB = (await request(`/api/scenarios/${rvB.body.id}`, 'GET', null, adminToken)).body;
      assert(renamed.status === 200 && rA.title === 'QA Review Alpha septic shock' && rB.code === 'QA-RV-B2' && rB.title.startsWith('QA Review Beta'), 'Bulk rename changes titles and codes (trimmed), leaving the rest');
      const blankName = await request('/api/scenarios/rename', 'POST', { changes: [{ id: rvA.body.id, title: 'ok' }, { id: rvB.body.id, title: '   ' }] }, adminToken);
      assert(blankName.status === 400 && (await request(`/api/scenarios/${rvA.body.id}`, 'GET', null, adminToken)).body.title === 'QA Review Alpha septic shock', 'A blank name stops the whole rename');
      const facultyBulkRename = await request('/api/scenarios/rename', 'POST', { changes: [{ id: rvA.body.id, title: 'Nope' }] }, facultyToken);
      assert(facultyBulkRename.status === 403, 'Read-Only users cannot rename scenarios');

      // Editors: only scenarios in their programmes
      await request(`/api/programmes/${edProg.id}`, 'PUT', { ...(await request('/api/programmes', 'GET', null, adminToken)).body.find(p => p.id === edProg.id), scenarioIds: [edDraft.body.id, rvA.body.id] }, adminToken);
      const edOwn = await request('/api/scenarios/reviews', 'POST', { ...review, ids: [rvA.body.id] }, editorToken);
      assert(edOwn.status === 200, 'An Editor can record a review for a scenario in their programme');
      const edOther = await request('/api/scenarios/reviews', 'POST', { ...review, ids: [rvA.body.id, rvB.body.id] }, editorToken);
      assert(edOther.status === 403, 'An Editor cannot review scenarios outside their programmes');
      const edRenameOther = await request('/api/scenarios/rename', 'POST', { changes: [{ id: rvB.body.id, title: 'Nope' }] }, editorToken);
      assert(edRenameOther.status === 403, 'An Editor cannot rename scenarios outside their programmes');

      // Copy with options
      const rvCopy = await request(`/api/scenarios/${rvA.body.id}/duplicate`, 'POST', { title: 'QA Paediatric septic shock', code: 'QA-RV-PAED', resetReview: true, includeFiles: false }, adminToken);
      if (rvCopy.body?.id) created.push(rvCopy.body.id);
      assert(rvCopy.status === 201 && rvCopy.body.title === 'QA Paediatric septic shock' && rvCopy.body.code === 'QA-RV-PAED', 'A copy can be given its own title and code');
      assert(rvCopy.body.lastReviewed === '' && rvCopy.body.nextReviewDue === '' && rvCopy.body.lastReviewedBy === '' && rvCopy.body.clinicalReviewer === '' && !rvCopy.body.reviewLog, 'A copy can start its review afresh, without the original\'s history');
      assert(rvCopy.body.createdAt && rvCopy.body.createdAt !== rA.createdAt, 'A copy records its own creation date');
      const keepCopy = await request(`/api/scenarios/${rvA.body.id}/duplicate`, 'POST', {}, adminToken);
      if (keepCopy.body?.id) created.push(keepCopy.body.id);
      assert(keepCopy.status === 201 && keepCopy.body.nextReviewDue === '2030-01-01' && /^\d{4}-\d{2}-\d{2}$/.test(keepCopy.body.versionHistory.at(-1).date), 'By default a copy keeps its review dates, and its version entry is dated YYYY-MM-DD');
      const blankCopy = await request(`/api/scenarios/${rvA.body.id}/duplicate`, 'POST', { title: '  ' }, adminToken);
      assert(blankCopy.status === 400, 'A copy cannot have a blank title');
      const edCopyNoProg = await request(`/api/scenarios/${rvB.body.id}/duplicate`, 'POST', {}, editorToken);
      assert(edCopyNoProg.status === 403, 'An Editor must copy into one of their programmes');
      const edCopy = await request(`/api/scenarios/${rvB.body.id}/duplicate`, 'POST', { programmeId: edProg.id }, editorToken);
      if (edCopy.body?.id) created.push(edCopy.body.id);
      assert(edCopy.status === 201 && (await progIds(edProg.id)).includes(edCopy.body.id), 'An Editor can copy a scenario into their own programme');
      const apiKeyRes = await request('/api/api-keys', 'POST', { email: 'admin@simhub.local', name: 'QA reviews key' }, adminToken);
      const keyReview = (await request('/api/scenarios/reviews', 'POST', review, apiKeyRes.body.key)).status;
      assert(keyReview === 403, 'API keys cannot record reviews');
      if (apiKeyRes.body?.id) await request(`/api/api-keys/${apiKeyRes.body.id}`, 'DELETE', null, adminToken);
    }

    for (const id of created) {
      await request(`/api/scenarios/${id}`, 'DELETE', null, adminToken);
      await request(`/api/recycle-bin/${id}`, 'DELETE', null, adminToken);
    }
    await request('/api/users/qa.editor@simhub.local', 'DELETE', null, adminToken);
    await request(`/api/programmes/${edProg.id}`, 'DELETE', null, adminToken);

    // -------------------------------------------------------------
    // TEST 8e: Welcome tour
    // -------------------------------------------------------------
    // Asset versioning: the page names the running build's CSS and JS, so an
    // upgrade never pairs it with old cached files.
    console.log('\nTesting Asset Versioning...');
    const pageRes = await fetch(`${BASE_URL}/`);
    const pageHtml = await pageRes.text();
    const version = (/css\/style\.css\?v=([0-9a-f]+)/.exec(pageHtml) || [])[1];
    assert(version && pageHtml.includes(`js/components.js?v=${version}`) && pageHtml.includes(`js/rules.js?v=${version}`), 'The page asks for versioned stylesheets and scripts');
    assert(/no-cache/.test(pageRes.headers.get('cache-control') || ''), 'The page itself is always rechecked with the server');
    const deepLink = await fetch(`${BASE_URL}/some/deep/link`);
    assert((await deepLink.text()).includes(`?v=${version}`), 'Every page address gets the versioned page');
    const cssRes = await fetch(`${BASE_URL}/css/style.css?v=${version}`);
    assert(/immutable/.test(cssRes.headers.get('cache-control') || '') && (await cssRes.text()).includes(`tokens.css?v=${version}`), 'Versioned assets can be cached for good, and the stylesheet imports versioned tokens');
    const oldCss = await fetch(`${BASE_URL}/css/style.css`);
    assert(/no-cache/.test(oldCss.headers.get('cache-control') || ''), 'Unversioned asset requests are always rechecked');

    console.log('\nTesting Welcome Tour...');
    await request('/api/me/tour', 'PUT', { seen: false }, facultyToken);
    const freshMe = await request('/api/me', 'GET', null, facultyToken);
    assert(freshMe.status === 200 && freshMe.body.user.tourCompletedAt === null, 'A user who has not seen the tour has no tourCompletedAt');
    const seenRes = await request('/api/me/tour', 'PUT', { seen: true }, facultyToken);
    assert(seenRes.status === 200 && !isNaN(Date.parse(seenRes.body.tourCompletedAt)), 'Marking the tour seen records when');
    const seenMe = await request('/api/me', 'GET', null, facultyToken);
    assert(seenMe.body.user.tourCompletedAt === seenRes.body.tourCompletedAt, '/api/me reports the tour as seen');
    const relogin = await request('/api/login', 'POST', { email: 'faculty@simhub.local', password: 'faculty123' });
    assert(relogin.body.user?.tourCompletedAt === seenRes.body.tourCompletedAt, 'Signing in again reports the tour as seen');
    assert((await request('/api/me/tour', 'PUT', { seen: 'yes' }, facultyToken)).status === 400, 'The tour flag must be true or false');
    const tourKey = (await request('/api/api-keys', 'POST', { email: 'faculty@simhub.local', name: 'QA tour key' }, adminToken)).body;
    assert((await request('/api/me/tour', 'PUT', { seen: false }, tourKey.key)).status === 403, 'API keys cannot change the tour flag');
    await request(`/api/api-keys/${tourKey.id}`, 'DELETE', null, adminToken);

    // -------------------------------------------------------------
    // TEST 8f: Programme categories
    // -------------------------------------------------------------
    console.log('\nTesting Programme Categories...');
    const catA = await request('/api/categories', 'POST', { name: 'QA Undergraduate', color: 'blue' }, adminToken);
    const catB = await request('/api/categories', 'POST', { name: 'QA Foundation' }, adminToken);
    assert(catA.status === 201 && catA.body.color === 'blue', 'Admin can create a category with a colour');
    assert(catB.status === 201 && catB.body.color && catB.body.color !== 'blue', 'A new category gets an unused colour by default');
    assert((await request('/api/categories', 'POST', { name: 'qa undergraduate' }, adminToken)).status === 409, 'Category names must be unique (ignoring case)');
    assert((await request('/api/categories', 'POST', { name: 'Bad colour', color: '#ff0000' }, adminToken)).status === 400, 'Colours must come from the palette');
    assert((await request('/api/categories', 'POST', { name: 'Nope' }, facultyToken)).status === 403, 'Only Admins can create categories');

    const renamed = await request(`/api/categories/${catA.body.id}`, 'PUT', { name: 'QA Medicine (UG)', color: 'green' }, adminToken);
    assert(renamed.status === 200 && renamed.body.name === 'QA Medicine (UG)' && renamed.body.color === 'green', 'Admin can rename and recolour a category');

    const allCats = (await request('/api/categories', 'GET', null, facultyToken)).body;
    const reordered = await request('/api/categories/reorder', 'POST', { ids: [...allCats.map(c => c.id)].reverse() }, adminToken);
    assert(reordered.status === 200 && reordered.body[0].id === allCats[allCats.length - 1].id, 'Categories can be reordered');
    assert((await request('/api/categories/reorder', 'POST', { ids: [catA.body.id] }, adminToken)).status === 400, 'Reordering must list every category');

    const catProg = await request('/api/programmes?replace=true', 'POST', { id: 'prog_qa_cat', name: 'QA Categorised', categoryId: catA.body.id, scenarioIds: [] }, adminToken);
    assert(catProg.status === 201 && catProg.body.categoryId === catA.body.id, 'A programme can belong to a category');
    assert((await request('/api/programmes/prog_qa_cat', 'PUT', { name: 'QA Categorised', categoryId: 'cat_missing', scenarioIds: [] }, adminToken)).status === 400, 'Unknown categories are refused');
    const moved = await request('/api/programmes/prog_qa_cat', 'PUT', { name: 'QA Categorised', categoryId: catB.body.id, scenarioIds: [] }, adminToken);
    assert(moved.status === 200 && moved.body.categoryId === catB.body.id, 'A programme can move to another category');

    const delCat = await request(`/api/categories/${catB.body.id}`, 'DELETE', null, adminToken);
    const progAfter = (await request('/api/programmes', 'GET', null, adminToken)).body.find(p => p.id === 'prog_qa_cat');
    assert(delCat.status === 200 && delCat.body.programmesUncategorised === 1 && progAfter && !progAfter.categoryId, 'Deleting a category keeps its programmes, uncategorised');

    const catKey = (await request('/api/api-keys', 'POST', { email: 'admin@simhub.local', name: 'QA category key' }, adminToken)).body;
    assert((await request('/api/categories', 'GET', null, catKey.key)).status === 200, 'API keys can read categories');
    assert((await request('/api/categories', 'POST', { name: 'Agent cat' }, catKey.key)).status === 403, 'API keys cannot change categories');
    await request(`/api/api-keys/${catKey.id}`, 'DELETE', null, adminToken);

    await request('/api/programmes/prog_qa_cat', 'DELETE', null, adminToken);
    await request(`/api/categories/${catA.body.id}`, 'DELETE', null, adminToken);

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
    // TEST 14: Versions and manikin export / import (LLEAP)
    // -------------------------------------------------------------
    console.log('\nTesting versions and LLEAP export and import...');
    const { readZip } = require('./exporters/zip');
    const mkCreate = await request('/api/scenarios', 'POST', {
      code: 'QA-MK-01', title: 'QA manikin export', version: '1.0',
      progression: [
        { phaseName: 'Baseline', vitals: { hr: '110', rr: '24', spo2: '91', bp: '125/80', temp: '37.2' }, manikin: { trendSeconds: 0, notes: '', settings: { rhythm: 'sinus', etco2: 35 } } },
        { phaseName: 'Arrest', vitals: { rr: '0' }, manikin: { trendSeconds: 60, notes: 'Start CPR', settings: { rhythm: 'vf' } } }
      ],
      manikin: { model: 'SimMan3G' }
    }, adminToken);
    assert(mkCreate.status === 201, 'A scenario with manikin settings saves');
    const mkId = mkCreate.body.id;
    await uploadFile(mkId, Buffer.from('%PDF-1.4 QA chart'), 'QA chart.pdf', adminToken);

    const mkBadSettings = await request(`/api/scenarios/${mkId}`, 'PUT', { ...mkCreate.body, progression: [{ phaseName: 'X', manikin: { settings: { rhythm: 'made-up' } } }] }, adminToken);
    assert(mkBadSettings.status === 400, 'An unknown rhythm is refused');

    const mkExport = await rawRequest(`/api/scenarios/${mkId}/export/lleap`, 'GET', null, {}, adminToken);
    assert(mkExport.status === 200, 'Export for LLEAP returns 200 OK');
    assert(/QA-MK-01 - QA manikin export\.thx/.test(decodeURIComponent(mkExport.headers['content-disposition'] || '')), 'The theme is named after the code and title');
    const mkFiles = readZip(mkExport.body).map(e => e.name);
    assert(['Scenario.xml', 'ScenarioInfo.xml', 'ScenarioPatient.xml', 'SoundPresets.xml', 'Labs/QA chart.pdf'].every(n => mkFiles.includes(n)), 'The theme holds the Laerdal files and the attached PDF');

    const mkFacultyExport = await rawRequest(`/api/scenarios/${mkId}/export/lleap`, 'GET', null, {}, facultyToken);
    assert(mkFacultyExport.status === 200, 'Read-Only faculty can export a scenario in use');

    const mkV2 = await request(`/api/scenarios/${mkId}`, 'PUT', { ...mkCreate.body, id: mkId, version: '2.0', progression: [{ ...mkCreate.body.progression[0], vitals: { ...mkCreate.body.progression[0].vitals, hr: '140' } }, mkCreate.body.progression[1]] }, adminToken);
    assert(mkV2.status === 200, 'Changing the version saves');
    const mkVersions = await request(`/api/scenarios/${mkId}/versions`, 'GET', null, adminToken);
    assert(mkVersions.body.snapshots?.length === 1 && mkVersions.body.snapshots[0].version === '1.0', 'The previous version is kept');
    const mkSame = await request(`/api/scenarios/${mkId}`, 'PUT', { ...mkV2.body }, adminToken);
    assert(mkSame.status === 200 && (await request(`/api/scenarios/${mkId}/versions`, 'GET', null, adminToken)).body.snapshots.length === 1, 'Saving without a new version number keeps no extra copy');
    const mkOld = await request(`/api/scenarios/${mkId}/versions/1`, 'GET', null, adminToken);
    assert(mkOld.body.scenario?.progression[0].vitals.hr === '110', 'The kept version has its own content');
    const mkOldExport = await rawRequest(`/api/scenarios/${mkId}/export/lleap?version=1`, 'GET', null, {}, adminToken);
    const mkOldXml = readZip(mkOldExport.body).find(e => e.name === 'Scenario.xml').data.toString();
    assert(mkOldExport.status === 200 && /AA:Id="Laerdal.Response.Ecg.HeartRate_bpm" NewValue="110"/.test(mkOldXml), 'An earlier version exports as it was');
    const mkMissing = await request(`/api/scenarios/${mkId}/versions/99`, 'GET', null, adminToken);
    assert(mkMissing.status === 404, 'A version that doesn\'t exist is 404');

    const mkBroken = await request(`/api/scenarios/${mkId}`, 'PUT', { ...mkV2.body, progression: [{ phaseName: 'Bad', vitals: { bp: 'low' } }] }, adminToken);
    assert(mkBroken.status === 200, 'A scenario with an unusable BP still saves');
    const mkRefused = await request(`/api/scenarios/${mkId}/export/lleap`, 'GET', null, adminToken);
    assert(mkRefused.status === 409 && Array.isArray(mkRefused.body.problems), 'Its export is refused with the problems listed');
    await request(`/api/scenarios/${mkId}`, 'PUT', { ...mkV2.body }, adminToken);

    const mkBulk = await rawRequest('/api/export/lleap', 'POST', Buffer.from(JSON.stringify({ scenarioIds: [mkId, 'scenario_does_not_exist'] })), { 'Content-Type': 'application/json' }, adminToken);
    const mkBulkFiles = mkBulk.status === 200 ? readZip(mkBulk.body) : [];
    assert(mkBulk.status === 200 && mkBulkFiles.some(e => e.name.endsWith('.thx')), 'Bulk export returns a ZIP of themes');
    const mkManifest = mkBulkFiles.find(e => e.name === 'manifest.csv')?.data.toString() || '';
    assert(/QA-MK-01/.test(mkManifest) && /was not found/.test(mkManifest), 'The manifest lists exported and skipped scenarios');
    const mkBulkEmpty = await request('/api/export/lleap', 'POST', { scenarioIds: [] }, adminToken);
    assert(mkBulkEmpty.status === 400, 'Bulk export needs at least one scenario');

    const mkImport = await rawRequest('/api/import/lleap', 'POST', mkExport.body, { 'Content-Type': 'application/octet-stream', 'X-File-Name': encodeURIComponent('QA-MK-01 - QA manikin export.thx') }, adminToken);
    assert(mkImport.status === 201 && mkImport.json?.files === 1, 'Importing the theme creates a scenario with its file');
    const mkImported = mkImport.json ? await request(`/api/scenarios/${mkImport.json.scenario.id}`, 'GET', null, adminToken) : { body: {} };
    assert(mkImported.body.review?.status === 'draft' && mkImported.body.progression?.[1]?.manikin?.settings?.rhythm === 'vf', 'The import is a draft with the phases and rhythms');
    const mkFacultyImport = await rawRequest('/api/import/lleap', 'POST', mkExport.body, { 'Content-Type': 'application/octet-stream' }, facultyToken);
    assert(mkFacultyImport.status === 403, 'Read-Only faculty cannot import');
    const mkJunk = await rawRequest('/api/import/lleap', 'POST', Buffer.from('not a theme'), { 'Content-Type': 'application/octet-stream' }, adminToken);
    assert(mkJunk.status === 422, 'A file that isn\'t a theme is refused');

    for (const id of [mkId, mkImport.json?.scenario?.id].filter(Boolean)) {
      await request(`/api/scenarios/${id}`, 'DELETE', null, adminToken);
      await request(`/api/recycle-bin/${id}`, 'DELETE', null, adminToken);
    }

    // -------------------------------------------------------------
    // ROBUSTNESS: malformed requests, edit conflicts, stale grants
    // -------------------------------------------------------------
    console.log('\n--- Robustness ---');
    const noBody = await new Promise((resolve) => {
      const r = http.request(`${BASE_URL}/api/login`, { method: 'POST' }, (res) => { res.resume(); res.on('end', () => resolve(res.statusCode)); });
      r.end();
    });
    assert(noBody === 400, 'A request with no body is answered 400, not a server error');
    const unknownPost = await request('/api/no-such-endpoint', 'POST', {}, adminToken);
    assert(unknownPost.status === 404 && unknownPost.body.error === 'API endpoint not found.', 'An unknown API path answers JSON for every method');

    // An edit made to an out-of-date copy is refused, so it can't silently
    // undo a save made in between (such as a review recorded elsewhere).
    const cfCreate = await request('/api/scenarios', 'POST', { code: 'QA-CONFLICT', title: 'QA conflict check' }, adminToken);
    const cfId = cfCreate.body.id;
    const cfOpened = (await request(`/api/scenarios/${cfId}`, 'GET', null, adminToken)).body;
    assert(typeof cfOpened.updatedAt === 'string', 'A saved scenario carries the time of its last save');
    const cfFirst = await request(`/api/scenarios/${cfId}`, 'PUT', { ...cfOpened, title: 'First save', baseUpdatedAt: cfOpened.updatedAt }, adminToken);
    assert(cfFirst.status === 200 && cfFirst.body.updatedAt !== cfOpened.updatedAt, 'A save made to the latest copy succeeds and moves updatedAt on');
    const cfStale = await request(`/api/scenarios/${cfId}`, 'PUT', { ...cfOpened, title: 'Stale save', baseUpdatedAt: cfOpened.updatedAt }, adminToken);
    assert(cfStale.status === 409 && cfStale.body.conflict === true, 'A save made to an out-of-date copy is refused as a conflict');
    assert((await request(`/api/scenarios/${cfId}`, 'GET', null, adminToken)).body.title === 'First save', 'The refused save changes nothing');
    const cfScript = await request(`/api/scenarios/${cfId}`, 'PUT', { ...cfOpened, title: 'Script save' }, adminToken);
    assert(cfScript.status === 200, 'Clients that do not send a base version (scripts, API keys) still save');
    await request(`/api/scenarios/${cfId}`, 'DELETE', null, adminToken);
    await request(`/api/recycle-bin/${cfId}`, 'DELETE', null, adminToken);

    // Deleting a programme takes it out of Editors' allocations, so a later
    // programme with the same id doesn't hand them edit rights again.
    const gpId = `prog_qa_grant_${Date.now()}`;
    await request('/api/programmes?replace=true', 'POST', { id: gpId, name: 'QA grant check', scenarioIds: [] }, adminToken);
    const gpEmail = `qa.grant.${Date.now()}@simhub.local`;
    await request('/api/users', 'POST', { email: gpEmail, name: 'QA Grant', role: 'Editor', password: 'QaGrant123!', programmeIds: [gpId] }, adminToken);
    await request(`/api/programmes/${gpId}`, 'DELETE', null, adminToken);
    const gpUser = (await request('/api/users', 'GET', null, adminToken)).body.find(u => u.email === gpEmail);
    assert(gpUser && !gpUser.programmeIds.includes(gpId), 'Deleting a programme removes it from Editors’ allocations');
    await request(`/api/users/${encodeURIComponent(gpEmail)}`, 'DELETE', null, adminToken);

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
