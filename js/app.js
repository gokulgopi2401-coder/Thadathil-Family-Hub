/* THADATHIL Family Hub - Firebase-backed application logic. */
const $ = (s, r = document) => r.querySelector(s),
    $$ = (s, r = document) => [...r.querySelectorAll(s)];
const db = window.HUB_DB;
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;'
} [c]));
const uid = () => Math.random().toString(36).slice(2, 9);
const fmtD = d => d ? new Date(d + 'T00:00').toLocaleDateString('en-IN', {
    day: 'numeric',
    month: 'short',
    year: 'numeric'
}) : '';
const inr = n => '₹' + Number(n || 0).toLocaleString('en-IN');
const COL = {
    member: 'members',
    committee: 'committees',
    post: 'posts',
    meetup: 'meetups',
    program: 'programs',
    fin: 'fin',
    gallery: 'gallery'
};
const STANDARD_COMMITTEE_ROLES = ['President', 'Secretary', 'Vice President', 'Vice President', 'Joint Secretary', 'Treasurer'];
const ICO = {
    Program: '🎤',
    Game: '🎯',
    Gift: '🎁',
    Prize: '🏆'
};
let PG = 'home',
    PID = '';
const HUB_PAGES = ['home','about','family','profile','committee','meetups','programs','fin','cel','gallery','poster','admin'];
window.HUB_PAGES = HUB_PAGES;
// Authorization state is supplied by Firebase Authentication in js/auth.js.
// The UI role is only a presentation aid; Firestore/Storage Rules enforce real access.
let ADMIN_MODE = false;
window.addEventListener('hub:role', e => {
    const role = e.detail?.role || 'guest';
    ADMIN_MODE = role === 'admin';
    document.body.classList.toggle('admin-mode', ADMIN_MODE);
    document.body.classList.toggle('committee-mode', role === 'committee');
    if (PG === 'fin' && !['admin', 'committee'].includes(role)) PG = 'home';
    renderAll();
});

/* ---------- data ---------- */
function def() {
    return {
        family: {
            name: 'THADATHIL',
            tagline: '',
            story: '',
            est: '',
            by: '',
            logo: '',
            banner: ''
        },
        members: [],
        committees: [],
        posts: [],
        meetups: [],
        programs: [],
        fin: [],
        gallery: []
    }
}

let S = def(), lastSaved = new Map(), saving = Promise.resolve(), familyDocExists = false, legacyMemberIds = new Set();
let pendingFamilyCsvImport = null;
const LEGACY_KEY = 'thadathil_hub_v2';
const DOC_COLLECTIONS = {members:'familyMembers', committees:'committees', posts:'posts', meetups:'meetups', programs:'programs', fin:'finance', gallery:'gallery'};
const PRIVATE_MEMBER_FIELDS = ['gender','ann','dob','dod','annRaw','dobRaw','dodRaw','csvRow','edu','job','phone','whatsapp','place','email','address','branch','marital','sibs','about'];
function splitMember(record) {
    const publicData = {};
    for (const key of ['name','gen','father','mother','spouse','spouseId','spouseIds','siblingIds','photo','photoPath','sphoto','sphotoPath']) {
        if (record[key] !== undefined) publicData[key] = record[key];
    }
    const privateData = {};
    for (const key of PRIVATE_MEMBER_FIELDS) if (record[key] !== undefined && record[key] !== '') privateData[key] = record[key];
    return {publicData, privateData};
}
function parseCsvRows(text) {
    const rows = [], row = [];
    let cell = '', quoted = false;
    for (let i = 0; i < text.length; i++) {
        const ch = text[i];
        if (quoted) {
            if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; }
            else if (ch === '"') quoted = false;
            else cell += ch;
        } else if (ch === '"') quoted = true;
        else if (ch === ',') { row.push(cell); cell = ''; }
        else if (ch === '\n' || ch === '\r') {
            if (ch === '\r' && text[i + 1] === '\n') i++;
            row.push(cell); cell = '';
            if (row.some(value => value.trim())) rows.push(row.splice(0)); else row.length = 0;
        } else cell += ch;
    }
    if (quoted) throw new Error('The CSV has an unclosed quoted field.');
    if (cell || row.length) { row.push(cell); if (row.some(value => value.trim())) rows.push(row); }
    if (rows.length < 2) throw new Error('The CSV must include a header row and at least one family member.');
    const headers = rows.shift().map(value => value.replace(/^\uFEFF/, '').trim().toLowerCase().replace(/[^a-z0-9]/g, ''));
    return rows.map((cells, index) => ({line:index + 2, values:Object.fromEntries(headers.map((header, i) => [header, String(cells[i] || '').trim()]))}));
}
function csvDate(value, field, line) {
    if (!value) return '';
    const isoMatch = value.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
    const dayFirst = value.match(/^(\d{1,2})[/.\-](\d{1,2})[/.\-](\d{4})$/);
    const monthName = value.match(/^(\d{1,2})[ -]([a-z]{3,})[ -](\d{2,4})$/i);
    let year, month, day;
    if (isoMatch) [, year, month, day] = isoMatch;
    else if (dayFirst) [, day, month, year] = dayFirst;
    else if (monthName) {
        const months = ['jan','feb','mar','apr','may','jun','jul','aug','sep','oct','nov','dec'];
        month = months.findIndex(m => monthName[2].toLowerCase().startsWith(m)) + 1;
        day = monthName[1]; year = monthName[3];
        if (year.length === 2) year = String(Number(year) <= 29 ? 2000 + Number(year) : 1900 + Number(year));
    } else throw new Error(`Row ${line}: ${field} needs a valid DD/MM/YYYY date.`);
    year = Number(year); month = Number(month); day = Number(day);
    const date = new Date(Date.UTC(year, month - 1, day));
    if (year < 1850 || year > 2200 || date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) throw new Error(`Row ${line}: ${field} is not a valid calendar date.`);
    return `${String(year).padStart(4,'0')}-${String(month).padStart(2,'0')}-${String(day).padStart(2,'0')}`;
}
const csvKey = value => String(value || '').normalize('NFKD').toLowerCase().replace(/[^a-z0-9]/g, '');
function familyCsvId(name, gen, disambiguator = '') {
    const source = `${gen}:${csvKey(name)}:${disambiguator}`;
    let hash = 2166136261;
    for (let i = 0; i < source.length; i++) { hash ^= source.charCodeAt(i); hash = Math.imul(hash, 16777619); }
    const slug = csvKey(name).slice(0, 32) || 'person';
    return `csv-${gen}-${slug}-${(hash >>> 0).toString(36)}`;
}
window.previewFamilyCSV = text => {
    if (window.HUB_ROLE !== 'admin') throw new Error('Administrator access is required.');
    const parsed = parseCsvRows(text), imported = [], errors = [], seen = new Set(), existingByKey = new Map();
    const headers = new Set(Object.keys(parsed[0]?.values || {}));
    if (['grandparents','parents','children','grandchildren'].some(header => !headers.has(header))) throw new Error('CSV must include the GRANDPARENTS, PARENTS, CHILDREN, and GRANDCHILDREN columns.');
    for (const member of S.members) {
        const key = `${Number(member.gen) || 0}:${csvKey(member.name)}`;
        if (!existingByKey.has(key)) existingByKey.set(key, []);
        existingByKey.get(key).push(member);
    }
    const generationColumns = [['grandparents',1],['parents',2],['children',3],['grandchildren',4]];
    const sourceCounts = new Map();
    for (const row of parsed) {
        const populated = generationColumns.filter(([column]) => row.values[column]);
        if (populated.length === 1) {
            const key = `${populated[0][1]}:${csvKey(row.values[populated[0][0]])}`;
            sourceCounts.set(key, (sourceCounts.get(key) || 0) + 1);
        }
    }
    let phoneReview = 0, dateReview = 0;
    for (const row of parsed) {
        const populated = generationColumns.filter(([column]) => row.values[column]);
        if (!populated.length && !Object.values(row.values).some(Boolean)) continue;
        if (populated.length !== 1) { errors.push(`Row ${row.line}: expected one name in the generation columns.`); continue; }
        const [column, gen] = populated[0], name = row.values[column];
        const key = `${gen}:${csvKey(name)}`;
        const duplicateSourceName = (sourceCounts.get(key) || 0) > 1;
        if (!duplicateSourceName && seen.has(key)) { errors.push(`Row ${row.line}: duplicate name in generation ${gen}; resolve it in the CSV before importing.`); continue; }
        seen.add(key);
        const matches = existingByKey.get(key) || [];
        let matched = matches[0];
        if (duplicateSourceName) {
            const sourceMatch = S.members.filter(member => `${Number(member.gen) || 0}:${csvKey(member.name)}` === key && Number(member.csvRow) === row.line);
            if (sourceMatch.length > 1 || (!sourceMatch.length && matches.length)) { errors.push(`Row ${row.line}: this repeated name also matches an existing profile. Provide its exact relationship mapping before importing this row.`); continue; }
            matched = sourceMatch[0];
        } else if (matches.length > 1) { errors.push(`Row ${row.line}: more than one existing profile matches this name and generation.`); continue; }
        const value = row.values;
        const privateData = {};
        privateData.csvRow = row.line;
        const mappings = [['whatsappno','whatsapp'],['phoneno','phone'],['occupation','job']];
        for (const [source, target] of mappings) if (value[source]) privateData[target] = value[source];
        for (const [source, target, label] of [['dob','dob','DOB'],['weddinganniversary','ann','Wedding Anniversary'],['deathanniversary','dod','Death Anniversary']]) {
            if (!value[source]) continue;
            try { privateData[target] = csvDate(value[source], label, row.line); }
            catch { privateData[`${target}Raw`] = value[source]; dateReview++; }
        }
        for (const field of ['whatsapp','phone']) if (privateData[field] && privateData[field].replace(/\D/g,'').length > 0 && (privateData[field].replace(/\D/g,'').length < 7 || privateData[field].replace(/\D/g,'').length > 15)) phoneReview++;
        imported.push({id:matched?.id || familyCsvId(name, gen, duplicateSourceName ? `row-${row.line}` : ''), name, gen, privateData, existing:!!matched});
    }
    const ids = new Set();
    for (const person of imported) {
        if (ids.has(person.id)) errors.push('Two CSV entries resolve to the same profile ID. Resolve duplicate names and try again.');
        ids.add(person.id);
        const idCollision = S.members.find(m => m.id === person.id && `${Number(m.gen) || 0}:${csvKey(m.name)}` !== `${person.gen}:${csvKey(person.name)}`);
        if (idCollision) errors.push('A generated profile ID conflicts with another existing profile. Contact the administrator.');
    }
    pendingFamilyCsvImport = errors.length ? null : imported;
    return {count:imported.length, newCount:imported.filter(p => !p.existing).length, updateCount:imported.filter(p => p.existing).length, phoneReview, dateReview, errors:[...new Set(errors)].slice(0, 20)};
};
window.clearFamilyCSVPreview = () => { pendingFamilyCsvImport = null; };
window.commitFamilyCSVImport = async () => {
    if (window.HUB_ROLE !== 'admin' || !pendingFamilyCsvImport) throw new Error('Preview a valid CSV while signed in as an administrator first.');
    let added = 0, updated = 0;
    for (const person of pendingFamilyCsvImport) {
        let member = S.members.find(item => item.id === person.id);
        if (member) { member.name = person.name; member.gen = person.gen; Object.assign(member, person.privateData); updated++; }
        else { member = {id:person.id, name:person.name, gen:person.gen, ...person.privateData}; S.members.push(member); added++; }
    }
    await persistChanges();
    pendingFamilyCsvImport = null;
    renderAll();
    return {added, updated};
};
let pendingFamilyTreeImport = null;
window.previewFamilyTreeLinks = () => {
    if (window.HUB_ROLE !== 'admin') throw new Error('Administrator access is required.');
    const seed = window.FAMILY_TREE_RELATIONSHIP_SEED;
    if (!seed) throw new Error('The diagram relationship data is unavailable. Reload the page.');
    const rows = new Map(), errors = [];
    for (const member of S.members) {
        const row = Number(member.csvRow);
        if (!Number.isInteger(row) || row < 2) continue;
        if (rows.has(row)) errors.push(`CSV source row ${row} matches more than one profile.`);
        else rows.set(row, member);
    }
    const requiredRows = new Set();
    seed.spousePairs.forEach(pair => pair.forEach(row => requiredRows.add(row)));
    seed.parentGroups.forEach(([father, mother, children]) => {
        requiredRows.add(father); requiredRows.add(mother); children.forEach(row => requiredRows.add(row));
    });
    [...requiredRows].forEach(row => { if (!rows.has(row)) errors.push(`CSV source row ${row} is missing; no links will be applied.`); });
    let childCount = 0;
    const parentPlan = [];
    for (const [fatherRow, motherRow, children] of seed.parentGroups) {
        const father = rows.get(fatherRow), mother = rows.get(motherRow);
        if (!father || !mother) continue;
        for (const childRow of children) {
            const child = rows.get(childRow);
            if (!child) continue;
            if ((child.father && child.father !== father.id) || (child.mother && child.mother !== mother.id)) {
                errors.push(`CSV source row ${childRow} already has a different parent link.`);
                continue;
            }
            parentPlan.push({child, father, mother});
            childCount++;
        }
    }
    const spousePlan = [];
    for (const [aRow, bRow] of seed.spousePairs) {
        const a = rows.get(aRow), b = rows.get(bRow);
        if (a && b && a.id !== b.id) spousePlan.push([a, b]);
        else if (a && b) errors.push(`CSV source rows ${aRow} and ${bRow} resolve to the same profile.`);
    }
    pendingFamilyTreeImport = errors.length ? null : {parentPlan, spousePlan};
    return {
        spousePairs: spousePlan.length,
        linkedChildren: childCount,
        unresolvedBranch4: seed.unresolved.branch4ParentRows.length,
        unresolvedDiagramRows: seed.unresolved.missingDiagramParents.length,
        errors: [...new Set(errors)]
    };
};
window.commitFamilyTreeLinks = async () => {
    if (window.HUB_ROLE !== 'admin' || !pendingFamilyTreeImport) throw new Error('Preview a valid diagram relationship import while signed in as an administrator first.');
    const {parentPlan, spousePlan} = pendingFamilyTreeImport;
    const backup = new Map();
    const remember = member => {
        if (!backup.has(member.id)) backup.set(member.id, {
            father: member.father, mother: member.mother,
            spouseId: member.spouseId, spouseIds: structuredClone(member.spouseIds || [])
        });
    };
    parentPlan.forEach(({child, father, mother}) => {
        remember(child); child.father = father.id; child.mother = mother.id;
    });
    spousePlan.forEach(([a, b]) => {
        remember(a); remember(b);
        a.spouseIds = [...new Set([...(a.spouseIds || []), a.spouseId || '', b.id].filter(Boolean))];
        b.spouseIds = [...new Set([...(b.spouseIds || []), b.spouseId || '', a.id].filter(Boolean))];
        a.spouseId ||= b.id; b.spouseId ||= a.id;
    });
    try {
        await saving;
        await persistChanges();
        pendingFamilyTreeImport = null;
        renderAll();
        return {spousePairs:spousePlan.length, linkedChildren:parentPlan.length};
    } catch (error) {
        for (const member of S.members) if (backup.has(member.id)) Object.assign(member, backup.get(member.id));
        renderAll();
        throw error;
    }
};
const toDataUrl = blob => new Promise((resolve, reject) => { const r = new FileReader(); r.onload = () => resolve(r.result); r.onerror = reject; r.readAsDataURL(blob); });
async function resolvePhoto(value) {
    if (!value || /^data:|^blob:|^https?:/.test(value) || !window.FIREBASE_STORAGE_ENABLED) return value || '';
    try {
        const blob = await firebase.storage().ref(value).getBlob();
        return toDataUrl(blob);
    } catch (error) {
        console.error('Could not read a private family photo', error);
        return '';
    }
}
async function prepareRecord(record) {
    const copy = structuredClone(record);
    for (const key of ['photo','sphoto','logo','banner']) {
        const pathKey = `${key}Path`;
        if (copy[key] && copy[key].startsWith('data:')) {
            if (!window.FIREBASE_STORAGE_ENABLED) throw new Error('Photo storage is not enabled for the live Firebase project yet.');
            let path = copy[pathKey];
            if (!path) {
                const blob = await (await fetch(copy[key])).blob();
                path = `family-media/${key}/${crypto.randomUUID()}.jpg`;
                await firebase.storage().ref(path).put(blob, {contentType: blob.type || 'image/jpeg'});
            }
            copy[pathKey] = path;
            record[pathKey] = path;
            copy[key] = path;
        } else if (copy[pathKey]) copy[key] = copy[pathKey];
    }
    return copy;
}
async function hydrateRecord(record) {
    const copy = {...record};
    for (const key of ['photo','sphoto','logo','banner']) {
        const path = copy[`${key}Path`] || (copy[key] && !/^(data:|blob:|https?:)/.test(copy[key]) ? copy[key] : '');
        if (path) { copy[`${key}Path`] = path; copy[key] = await resolvePhoto(path); }
    }
    return copy;
}
function stable(value) {
    if (Array.isArray(value)) return `[${value.map(stable).join(',')}]`;
    if (value && typeof value === 'object') return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${stable(value[key])}`).join(',')}}`;
    return JSON.stringify(value);
}
async function loadHubData(isCurrent = () => true) {
    const familySnap = await db.collection('family').doc('main').get();
    familyDocExists = familySnap.exists;
    const next = def();
    if (familySnap.exists) next.family = await hydrateRecord(familySnap.data());
    for (const key of Object.keys(DOC_COLLECTIONS)) {
        if (key === 'members') continue;
        if (key === 'fin' && !['admin','committee'].includes(window.HUB_ROLE)) continue;
        const snap = await db.collection(DOC_COLLECTIONS[key]).get();
        next[key] = await Promise.all(snap.docs.map(async d => hydrateRecord({...d.data(), id:d.id})));
    }
    const memberSnap = await db.collection('familyMembers').get();
    const privateById = new Map();
    legacyMemberIds = new Set();
    if (window.HUB_ROLE === 'admin') {
        const [privateSnap, legacySnap] = await Promise.all([
            db.collection('memberPrivate').get(),
            db.collection('members').get()
        ]);
        privateSnap.docs.forEach(d => privateById.set(d.id, d.data()));
        const memberById = new Map(memberSnap.docs.map(d => [d.id, {...d.data(), id:d.id}]));
        // Legacy records remain admin-only until an admin saves them into the split collections.
        legacySnap.docs.forEach(d => {
            if (!memberById.has(d.id)) {
                legacyMemberIds.add(d.id);
                memberById.set(d.id, {...d.data(), id:d.id});
            }
        });
        next.members = await Promise.all([...memberById.values()].map(async item => ({...await hydrateRecord(item), ...(privateById.get(item.id) || {})})));
    } else {
        next.members = await Promise.all(memberSnap.docs.map(async d => await hydrateRecord({...d.data(), id:d.id})));
    }
    if (!isCurrent()) return false;
    S = next;
    lastSaved.clear();
    for (const key of Object.keys(DOC_COLLECTIONS)) {
        if (key === 'members') {
            for (const item of S.members) {
                const {publicData, privateData} = splitMember(await prepareRecord(item));
                if (memberSnap.docs.some(d => d.id === item.id)) lastSaved.set(`members/${item.id}`, stable({publicData, privateData: window.HUB_ROLE === 'admin' ? privateData : {}}));
                else if (legacyMemberIds.has(item.id)) lastSaved.set(`members/${item.id}`, 'LEGACY_ADMIN_ONLY');
            }
            continue;
        }
        for (const item of S[key]) lastSaved.set(`${key}/${item.id}`, stable(await prepareRecord(item)));
    }
    lastSaved.set('family/main', stable(await prepareRecord(S.family)));
    renderAll();
    return true;
}
window.loadHubData = loadHubData;
window.getLegacyMemberCount = () => legacyMemberIds.size;
window.migrateLegacyFamilyMembers = async () => {
    if (window.HUB_ROLE !== 'admin') throw new Error('Administrator access is required.');
    if (!legacyMemberIds.size) return 0;
    await persistChanges();
    return legacyMemberIds.size;
};
window.clearHubData = () => { S = def(); lastSaved.clear(); familyDocExists = false; renderAll(); };
window.canImportLegacyHubData = () => !familyDocExists && !Object.keys(DOC_COLLECTIONS).some(key => S[key]?.length);
window.importLegacyHubData = async () => {
    if (window.HUB_ROLE !== 'admin' || !window.canImportLegacyHubData()) throw new Error('Import is only available when the Firestore family hub is empty.');
    const raw = localStorage.getItem(LEGACY_KEY);
    if (!raw) throw new Error('No legacy family data was found in this browser.');
    const legacy = JSON.parse(raw);
    if (!legacy || typeof legacy !== 'object') throw new Error('The legacy family data could not be read.');
    S = {...def(), ...legacy, family: {...def().family, ...(legacy.family || {})}};
    for (const key of Object.keys(DOC_COLLECTIONS)) if (!Array.isArray(S[key])) S[key] = [];
    S.gallery = S.gallery.filter(item => item.photo || item.photoPath);
    for (const key of Object.keys(DOC_COLLECTIONS)) S[key].forEach(item => { if (!item.id) item.id = uid(); });
    lastSaved.clear();
    await persistChanges();
    familyDocExists = true;
    renderAll();
    return true;
};
async function persistChanges() {
    const changes = [];
    const family = await prepareRecord(S.family), familyKey = 'family/main';
    if (lastSaved.get(familyKey) !== stable(family)) changes.push({key:familyKey, ref:db.collection('family').doc('main'), data:family});
    for (const key of Object.keys(DOC_COLLECTIONS)) {
        const col = DOC_COLLECTIONS[key], current = new Set();
        for (const item of S[key]) {
            current.add(item.id);
            if (key === 'members') {
                const prepared = await prepareRecord(item), {publicData, privateData} = splitMember(prepared), cacheKey = `members/${item.id}`;
                if (lastSaved.get(cacheKey) !== stable({publicData, privateData})) {
                    const ref = db.collection('familyMembers').doc(item.id);
                    if (window.HUB_ROLE === 'committee') {
                        const current = await ref.get();
                        if (!current.exists) throw new Error(`Family member ${item.name || item.id} is missing from the approved family records. Ask an admin to restore it.`);
                        const currentData = current.data(), patch = {}, editable = ['name','gen','father','mother','spouse','spouseId','spouseIds','siblingIds'];
                        editable.forEach(field => {
                            if (Object.hasOwn(publicData, field) && stable(publicData[field]) !== stable(currentData[field])) patch[field] = publicData[field];
                        });
                        if (Object.keys(patch).length) changes.push({key:cacheKey, ref, data:patch, update:true});
                    } else {
                        changes.push({key:cacheKey, ref, data:publicData});
                        if (window.HUB_ROLE === 'admin') changes.push({key:`private/${item.id}`, ref:db.collection('memberPrivate').doc(item.id), data:privateData});
                    }
                }
                continue;
            }
            const data = await prepareRecord(item), cacheKey = `${key}/${item.id}`;
            if (lastSaved.get(cacheKey) !== stable(data)) changes.push({key:cacheKey, ref:db.collection(col).doc(item.id), data});
        }
        for (const cacheKey of [...lastSaved.keys()]) if (cacheKey.startsWith(`${key}/`) && !current.has(cacheKey.slice(key.length+1))) {
            const id = cacheKey.slice(key.length+1);
            const collection = key === 'members' ? 'familyMembers' : col;
            changes.push({key:cacheKey, ref:db.collection(collection).doc(id), delete:true});
            if (key === 'members' && window.HUB_ROLE === 'admin') {
                changes.push({key:`private/${id}`, ref:db.collection('memberPrivate').doc(id), delete:true});
                if (legacyMemberIds.has(id)) changes.push({key:`legacy/${id}`, ref:db.collection('members').doc(id), delete:true});
            }
        }
    }
    for (let i=0; i<changes.length; i+=450) {
        const batch = db.batch();
        changes.slice(i,i+450).forEach(change => change.delete ? batch.delete(change.ref) : change.update ? batch.update(change.ref, change.data) : batch.set(change.ref, change.data, {merge:true}));
        await batch.commit();
    }
    changes.forEach(change => change.delete ? lastSaved.delete(change.key) : lastSaved.set(change.key, stable(change.data)));
    for (const change of changes) if (change.key.startsWith('members/')) {
        const id = change.key.slice('members/'.length), item = S.members.find(m => m.id === id);
        if (item) { const {publicData, privateData} = splitMember(item); lastSaved.set(change.key, stable({publicData, privateData})); }
    }
    legacyMemberIds.clear();
}
function save() {
    saving = saving.then(persistChanges).catch(error => {
        console.error('Could not save family hub data', error);
        const detail = error?.code ? `${error.code}: ${error.message || 'Firebase rejected the write.'}` : (error?.message || 'Check your connection and Firebase permissions.');
        alert(`Your changes could not be saved. ${detail}`);
    });
    return saving;
}

/* ---------- helpers ---------- */
const byId = id => S.members.find(m => m.id === id),
    mname = id => (S.meetups.find(m => m.id === id) || {}).title || '';
const ph = (m, c = 'av') => `<div class="${c}">${m.photo?`<img src="${m.photo}" alt="">`:esc((m.name||'?')[0]).toUpperCase()}</div>`;
const life = m => ADMIN_MODE && (m.dob || m.dod) ? `${(m.dob||'?').slice(0,4)}${m.dod?' – '+m.dod.slice(0,4):''}` : '';

function age(m) {
    if (!m.dob) return '';
    const e = m.dod ? new Date(m.dod) : new Date(),
        b = new Date(m.dob);
    let a = e.getFullYear() - b.getFullYear();
    if (e < new Date(e.getFullYear(), b.getMonth(), b.getDate())) a--;
    return a
}

function nextOcc(ds) {
    if (!ds) return null;
    const [y, m, d] = ds.split('-').map(Number), t = new Date();
    t.setHours(0, 0, 0, 0);
    let n = new Date(t.getFullYear(), m - 1, d);
    if (n < t) n = new Date(t.getFullYear() + 1, m - 1, d);
    return {
        date: n,
        days: Math.round((n - t) / 864e5),
        n: n.getFullYear() - y
    }
}
const iso = d => `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`,
    inDays = d => d === 0 ? 'Today' : d === 1 ? 'Tomorrow' : `In ${d} days`,
    tc = t => String(t || '').toLowerCase().replace(/(^|\s)\S/g, c => c.toUpperCase()),
    inrS = n => (n < 0 ? '−' : '') + inr(Math.abs(n));

function celebs() {
    const o = [];
    S.members.forEach(m => {
        let x = !m.dod && nextOcc(m.dob);
        if (x) o.push({
            kind: 'birthday',
            m,
            ...x,
            label: ADMIN_MODE ? `${m.name} turns ${x.n}` : m.name
        });
        x = nextOcc(m.ann);
        if (x && !m.dod) o.push({
            kind: 'anniversary',
            m,
            ...x,
            label: `${m.name}${spousesOf(m).length ? ' & ' + spousesOf(m).map(sp => sp.name).join(', ') : (m.spouse ? ' & ' + m.spouse : '')}${ADMIN_MODE ? ` · ${x.n} years` : ''}`
        })
    });
    return o.sort((a, b) => a.days - b.days)
}
const empty = t => `<div class="empty">${t}</div>`;
const canEditRecord = k => ADMIN_MODE || window.HUB_ROLE === 'committee' && ['family','member','fin'].includes(k);
const canDeleteRecord = k => ADMIN_MODE || window.HUB_ROLE === 'committee' && k === 'fin';
const acts = (k, id, extra = '') => `<div class="acts">${extra}${canEditRecord(k) ? `<button class="btn g s family-editor-action" onclick="openDlg('${k}','${id}')">Edit</button>` : ''}${canDeleteRecord(k) ? `<button class="btn g s d" onclick="del('${k}','${id}')">Delete</button>` : ''}</div>`;

/* ---------- navigation ---------- */
function go(p, id, writeHash = true) {
    if (['meetups', 'programs', 'poster', 'admin'].includes(p) && window.HUB_ROLE !== 'admin') { alert('This section is available to administrators only.'); p = 'home'; }
    if (p === 'fin' && !['admin', 'committee'].includes(window.HUB_ROLE)) { alert('Finance is available to committee members only.'); p = 'home'; }
    PG = p;
    if (id) PID = id;
    if (writeHash && location.hash !== `#${p}`) location.hash = p;
    $$('.page').forEach(s => s.hidden = s.id !== 'p-' + p);
    $$('#nav button').forEach(b => b.classList.toggle('on', b.dataset.p === (p === 'profile' ? 'family' : p)));
    window.scrollTo(0, 0);
    renderAll()
}
$('#nav').onclick = e => {
    const b = e.target.closest('button');
    if (b) go(b.dataset.p)
};
window.addEventListener('hashchange', () => {
    const page = location.hash.slice(1);
    if (HUB_PAGES.includes(page)) go(page, undefined, false);
    else go('home');
});

/* ---------- generic dialogs (fields live in index.html) ---------- */
const SRC = {
    members: () => [...S.members].sort((a, b) => (a.gen - b.gen) || a.name.localeCompare(b.name)).map(m => [m.id, `${m.name} (G${m.gen})`]),
    meetups: () => S.meetups.map(m => [m.id, m.title]),
    committees: () => [...S.committees].sort((a, b) => Number(!!b.cur) - Number(!!a.cur) || a.name.localeCompare(b.name)).map(c => [c.id, `${c.name}${c.cur ? ' (Current)' : ''}`])
};

function openDlg(k, id) {
    const committeeEdit = window.HUB_ROLE === 'committee' && (k === 'family' || (k === 'member' && !!id));
    if (!ADMIN_MODE && !(k === 'fin' && window.HUB_ROLE === 'committee') && !committeeEdit) return alert('Administrator access is required to make changes.');
    const d = $('#d-' + k),
        f = $('form', d);
    f.reset();
    $$('select[data-src]', f).forEach(s => {
        const opts = SRC[s.dataset.src]().filter(([v]) => !(k === 'member' && id && v === id));
        const blank = !s.multiple && s.dataset.blank !== undefined ? `<option value="">${s.dataset.blank}</option>` : '';
        s.innerHTML = blank + opts.map(([v, t]) => `<option value="${v}">${esc(t)}</option>`).join('');
    });
    if (k === 'post' && !id) {
        const current = S.committees.find(committee => committee.cur);
        if (current) $('select[name="cid"]', f).value = current.id;
        else if (S.committees.length === 1) $('select[name="cid"]', f).value = S.committees[0].id;
    }
    $$('datalist', f).forEach(l => {
        const values = l.id === 'dl-mem' ? S.members.map(m => m.name) : l.id === 'dl-committee-roles' ? [...new Set(STANDARD_COMMITTEE_ROLES)] : [...new Set(S.gallery.map(g => g.album))];
        l.innerHTML = values.map(v => `<option value="${esc(v)}">`).join('');
    });
    const it = k === 'family' ? S.family : id ? S[COL[k]].find(x => x.id === id) : {};
    const selectedSpouseIds = Array.isArray(it.spouseIds) && it.spouseIds.length ? it.spouseIds : (it.spouseId ? [it.spouseId] : []);
    const selectedChildIds = k === 'member' && it.id ? kidsOf(it).map(child => child.id) : [];
    const legacySiblingNames = String(it.sibs || '').split(',').map(name => name.trim().toLocaleLowerCase()).filter(Boolean);
    const selectedSiblingIds = k === 'member' && it.id ? [...new Set([
        ...siblingsOf(it).map(sibling => sibling.id),
        ...S.members.filter(sibling => sibling.id !== it.id && legacySiblingNames.includes(String(sibling.name || '').trim().toLocaleLowerCase())).map(sibling => sibling.id)
    ])] : [];
    const spousePicker = $('#spouse-picker', f);
    if (spousePicker) {
        spousePicker.innerHTML = SRC.members().filter(([memberId]) => !(id && memberId === id)).map(([memberId, label]) =>
            `<label class="spouse-option"><input type="checkbox" name="spouseIds" value="${esc(memberId)}" ${selectedSpouseIds.includes(memberId) ? 'checked' : ''}><span>${esc(label)}</span></label>`
        ).join('') || '<p class="mut">Add other family members before linking spouses.</p>';
    }
    const childrenPicker = $('#children-picker', f);
    if (childrenPicker) {
        childrenPicker.innerHTML = SRC.members().filter(([memberId]) => !(id && memberId === id)).map(([memberId, label]) =>
            `<label class="children-option"><input type="checkbox" name="childIds" value="${esc(memberId)}" ${selectedChildIds.includes(memberId) ? 'checked' : ''}><span>${esc(label)}</span></label>`
        ).join('') || '<p class="mut">Add family member records before linking children.</p>';
        const existingRole = selectedChildIds.map(childId => byId(childId)).map(child => child?.father === id ? 'father' : child?.mother === id ? 'mother' : '').find(Boolean);
        const role = existingRole || (it.gender === 'Female' ? 'mother' : 'father');
        const roleSelect = f.elements.namedItem('childParentRole');
        if (roleSelect) roleSelect.value = role;
    }
    const siblingsPicker = $('#siblings-picker', f);
    if (siblingsPicker) {
        siblingsPicker.innerHTML = SRC.members().filter(([memberId]) => !(id && memberId === id)).map(([memberId, label]) =>
            `<label class="siblings-option"><input type="checkbox" name="siblingIds" value="${esc(memberId)}" ${selectedSiblingIds.includes(memberId) ? 'checked' : ''}><span>${esc(label)}</span></label>`
        ).join('') || '<p class="mut">Add family member records before linking siblings.</p>';
    }
    for (const el of f.elements) {
        if (!el.name) continue;
        if (el.name === 'spouseIds') el.checked = selectedSpouseIds.includes(el.value);
        else if (el.name === 'childIds') el.checked = selectedChildIds.includes(el.value);
        else if (el.name === 'siblingIds') el.checked = selectedSiblingIds.includes(el.value);
        else if (el.type === 'checkbox') el.checked = !!it[el.name];
        else el.value = it[el.name] ?? (el.tagName === 'SELECT' ? el.value : '')
    }
    if (k === 'family' || k === 'member') {
        const committeePrivateFields = k === 'family'
            ? ['logo']
            : ['gender','ann','dob','dod','edu','job','phone','whatsapp','place','email','address','branch','marital','sibs','about','photo','sphoto'];
        committeePrivateFields.forEach(name => {
            const field = f.elements.namedItem(name), label = field?.closest('label');
            if (label) label.hidden = committeeEdit;
        });
    }
    if (k === 'committee' && !id && !S.committees.some(committee => committee.cur)) {
        $('input[name="cur"]', f).checked = true;
    }
    if (k === 'post') {
        const current = S.committees.find(committee => committee.cur);
        const selectedId = $('select[name="cid"]', f).value;
        const setCurrent = $('[data-post-current]', f);
        setCurrent.hidden = !selectedId || current?.id === selectedId;
        $('input[name="makeCurrent"]', f).checked = !current && S.committees.length === 1 && !!selectedId;
    }
    $$('.pv', f).forEach(p => {
        const v = it[p.dataset.f];
        p.src = v || '';
        p.style.display = v ? 'block' : 'none'
    });
    d.showModal()
}
document.addEventListener('click', e => {
    if (e.target.matches('[data-close]')) e.target.closest('dialog').close()
});
document.addEventListener('input', e => {
    if (!['spouse-search','children-search','siblings-search'].includes(e.target.id)) return;
    const query = e.target.value.trim().toLowerCase();
    const selector = e.target.id === 'spouse-search' ? '.spouse-option' : e.target.id === 'children-search' ? '.children-option' : '.siblings-option';
    const container = e.target.id === 'spouse-search' ? $('#spouse-picker') : e.target.id === 'children-search' ? $('#children-picker') : $('#siblings-picker');
    $$(selector, container).forEach(option => {
        option.hidden = !option.textContent.toLowerCase().includes(query);
    });
});
document.addEventListener('change', async e => {
    const t = e.target;
    if (t.matches('select[name="cid"]') && t.form?.dataset.k === 'post') {
        const current = S.committees.find(committee => committee.cur);
        const setCurrent = $('[data-post-current]', t.form);
        setCurrent.hidden = !t.value || current?.id === t.value;
        if (current?.id !== t.value && S.committees.length !== 1) $('input[name="makeCurrent"]', t.form).checked = false;
    }
    if (t.matches('input[data-to]') && t.files[0]) {
        const f = t.form,
            v = await shrink(t.files[0], +t.dataset.max || 600, .82, !!t.dataset.sq);
        f.elements[t.dataset.to].value = v;
        const p = $(`.pv[data-f="${t.dataset.to}"]`, f);
        if (p) { p.src = v; p.style.display = 'block'; }
    }
});
document.addEventListener('submit', e => {
    const f = e.target.closest('form[data-k]');
    if (!f) return;
    const formKind = f.dataset.k;
    const committeeEdit = window.HUB_ROLE === 'committee' && (formKind === 'family' || (formKind === 'member' && !!f.elements.id?.value));
    if (!ADMIN_MODE && !(formKind === 'fin' && window.HUB_ROLE === 'committee') && !committeeEdit) { e.preventDefault(); alert('Administrator access is required to make changes.'); return; }
    e.preventDefault();
    const k = formKind,
        d = {};
    for (const el of f.elements) {
        if (!el.name || el.type === 'file') continue;
        if (el.name === 'spouseIds') {
            if (el.checked) (d.spouseIds ||= []).push(el.value);
            continue;
        }
        if (el.name === 'childIds') {
            if (el.checked) (d.childIds ||= []).push(el.value);
            continue;
        }
        if (el.name === 'siblingIds') {
            if (el.checked) (d.siblingIds ||= []).push(el.value);
            continue;
        }
        d[el.name] = el.type === 'checkbox' ? el.checked : (el.tagName === 'SELECT' && el.multiple ? [...el.selectedOptions].map(option => option.value).filter(Boolean) : el.value)
    }
    const makePostCommitteeCurrent = k === 'post' && !!d.makeCurrent;
    delete d.makeCurrent;
    if (committeeEdit && k === 'member') ['gender','ann','dob','dod','edu','job','phone','whatsapp','place','email','address','branch','marital','sibs','about','photo','sphoto'].forEach(name => delete d[name]);
    if (committeeEdit && k === 'family') delete d.logo;
    $$('input[type="file"][data-to]', f).forEach(input => { if (input.files?.length) d[`${input.dataset.to}Path`] = ''; });
    if (k === 'family') Object.assign(S.family, d);
    else {
        const arr = S[COL[k]],
            id = d.id;
        delete d.id;
        let it;
        const selectedSpouseIds = k === 'member' ? (Array.isArray(d.spouseIds) ? d.spouseIds : []) : null;
        const previousSpouseIds = k === 'member' && id ? linkedSpouseIds(byId(id)) : [];
        const selectedChildIds = k === 'member' ? (Array.isArray(d.childIds) ? d.childIds : []) : null;
        const selectedSiblingIds = k === 'member' ? (Array.isArray(d.siblingIds) ? d.siblingIds : []) : null;
        const parentRole = d.childParentRole === 'mother' ? 'mother' : 'father';
        const previousChildIds = k === 'member' && id ? kidsOf(byId(id)).map(child => child.id) : [];
        const previousSiblingIds = k === 'member' && id && Array.isArray(byId(id)?.siblingIds) ? [...byId(id).siblingIds] : [];
        delete d.childIds;
        delete d.childParentRole;
        delete d.siblingIds;
        if (id) {
            it = arr.find(x => x.id === id);
            if (!it) return;
            Object.assign(it, d)
        } else {
            it = {
                id: uid(),
                ...d
            };
            arr.push(it)
        }
        if (k === 'member') {
            syncSpouseLinks(it, selectedSpouseIds, previousSpouseIds);
            syncChildLinks(it, selectedChildIds, previousChildIds, parentRole);
            syncSiblingLinks(it, selectedSiblingIds, previousSiblingIds);
        }
        if (k === 'post' && makePostCommitteeCurrent) {
            const selectedCommittee = S.committees.find(committee => committee.id === it.cid);
            if (selectedCommittee) {
                S.committees.forEach(committee => { committee.cur = committee.id === selectedCommittee.id; });
                addMissingStandardPosts(selectedCommittee);
            }
        }
        if (k === 'committee' && it.cur) {
            S.committees.forEach(c => { if (c !== it) c.cur = false; });
            if (!S.posts.some(post => post.cid === it.id)) {
                STANDARD_COMMITTEE_ROLES.forEach((role, index) => S.posts.push({id:uid(), cid:it.id, role, person:'', phone:'', order:index + 1}));
            }
        }
    }
    save();
    f.closest('dialog').close();
    renderAll()
});

function del(k, id) {
    if (!ADMIN_MODE && !(k === 'fin' && window.HUB_ROLE === 'committee')) return alert('Administrator access is required to make changes.');
    if (!confirm('Delete this entry?')) return;
    const c = COL[k];
    S[c] = S[c].filter(x => x.id !== id);
    if (k === 'committee') S.posts = S.posts.filter(p => p.cid !== id);
    if (k === 'meetup') S.programs = S.programs.filter(p => p.mid !== id);
    if (k === 'member') S.members.forEach(m => {
        if (m.father === id) m.father = '';
        if (m.mother === id) m.mother = '';
        if (Array.isArray(m.spouseIds)) m.spouseIds = m.spouseIds.filter(spouseId => spouseId !== id);
        if (m.spouseId === id) m.spouseId = (m.spouseIds || [])[0] || '';
    });
    save();
    if (PG === 'profile') go('family');
    else renderAll()
}

function addMissingStandardPosts(current) {
    const existingCounts = new Map();
    S.posts.filter(post => post.cid === current.id).forEach(post => {
        const role = String(post.role || '').trim().toLowerCase();
        existingCounts.set(role, (existingCounts.get(role) || 0) + 1);
    });
    const neededCounts = new Map();
    STANDARD_COMMITTEE_ROLES.forEach(role => neededCounts.set(role.toLowerCase(), (neededCounts.get(role.toLowerCase()) || 0) + 1));
    const added = [];
    for (const role of STANDARD_COMMITTEE_ROLES) {
        const key = role.toLowerCase(), currentCount = existingCounts.get(key) || 0, neededCount = neededCounts.get(key) || 0;
        if (currentCount < neededCount) {
            const order = S.posts.filter(post => post.cid === current.id).reduce((max, post) => Math.max(max, Number(post.order) || 0), 0) + 1;
            S.posts.push({id:uid(), cid:current.id, role, person:'', phone:'', order});
            existingCounts.set(key, currentCount + 1);
            added.push(role);
        }
    }
    return added;
}

function addStandardCommitteePosts() {
    if (window.HUB_ROLE !== 'admin') return alert('Administrator access is required to add committee posts.');
    const current = S.committees.find(c => c.cur);
    if (!current) return alert('Create a committee and mark it current first.');
    const added = addMissingStandardPosts(current);
    if (!added.length) return alert('All six standard committee positions already exist. Edit a post to assign its member.');
    save();
    renderAll();
}

function openCommitteePost(id) {
    if (!ADMIN_MODE) return alert('Administrator access is required to add committee posts.');
    if (!S.committees.length) {
        alert('Create and save a committee first. Mark it as current to start with the six standard positions.');
        openDlg('committee');
        return;
    }
    openDlg('post', id);
}

function shrink(file, max, q, sq) {
    return new Promise(res => {
        const r = new FileReader();
        r.onload = () => {
            const i = new Image();
            i.onload = () => {
                const c = document.createElement('canvas'),
                    g = c.getContext('2d');
                if (sq) {
                    const n = Math.min(i.width, i.height);
                    c.width = c.height = max;
                    g.drawImage(i, (i.width - n) / 2, (i.height - n) / 2, n, n, 0, 0, max, max)
                } else {
                    const k = Math.min(1, max / Math.max(i.width, i.height));
                    c.width = i.width * k;
                    c.height = i.height * k;
                    g.drawImage(i, 0, 0, c.width, c.height)
                }
                res(c.toDataURL('image/jpeg', q))
            };
            i.src = r.result
        };
        r.readAsDataURL(file)
    })
}
$('#bn').onchange = async e => {
    if (!ADMIN_MODE) { e.target.value = ''; return alert('Admin login is required to change the banner.'); }
    if (e.target.files[0]) {
        S.family.banner = await shrink(e.target.files[0], 1400, .75);
        save();
        renderAll()
    }
};

/* ---------- renderers ---------- */
function renderAll() {
    rBrand();
    rHome();
    rFamily();
    rProfile();
    rCommittee();
    rMeetups();
    rPrograms();
    rFin();
    rCel();
    rGallery();
    if (PG === 'poster') fillItems(true)
}

function rBrand() {
    const f = S.family;
    $('#hname').textContent = f.name;
    $('#htag').textContent = f.tagline;
    const story = $('#family-story');
    if (story) story.textContent = f.story || 'Our family story will be shared here soon.';
    if (f.logo) $('#logo').innerHTML = `<img src="${f.logo}" alt="${esc(f.name)} logo">`;
    document.title = f.name + ' Family Hub';
    $('#foot-name').textContent = `${tc(f.name)} Family Hub`;
    $('#foot-year').textContent = String(new Date().getFullYear());
    $('#foot-credit').textContent = f.by ? `Created by ${f.by}` : 'A place to connect, remember and celebrate'
}

function hideStart() {
    try { localStorage.setItem('thadathil_start_hide', '1'); } catch (e) {}
    rHome()
}

function rHome() {
    document.body.classList.toggle('public-home', !ADMIN_MODE);
    document.body.classList.toggle('admin-home', ADMIN_MODE);
    const f = S.family,
        n = S.members.length,
        g = Math.max(0, ...S.members.map(m => +m.gen || 0)),
        inc = S.fin.filter(x => x.type !== 'Expense').reduce((a, x) => a + +x.amt, 0),
        ex = S.fin.filter(x => x.type === 'Expense').reduce((a, x) => a + +x.amt, 0);
    /* hero */
    $('#hero-t').textContent = `The ${tc(f.name)} family`;
    $('#hero-tag').textContent = f.tagline || '';
    $('#hero-s').textContent = ADMIN_MODE ? (n ? `${n} member${n>1?'s':''} across ${g} generation${g>1?'s':''}${f.est?', together since '+f.est:''}.` : 'Start by adding your eldest family member, then build the tree from there.') : (f.est ? `Connected by generations of memories since ${f.est}.` : 'A place to connect, remember and celebrate our family.');
    const im = $('#hero-img');
    im.hidden = !f.banner;
    if (f.banner) im.src = f.banner;
    else im.removeAttribute('src');
    /* first-run checklist */
    const done = {
        members: n > 0,
        logo: !!f.logo,
        banner: !!f.banner,
        committee: S.posts.some(p => p.person),
        meetup: S.meetups.length > 0,
        gallery: S.gallery.length > 0
    };
    $$('#home-start [data-step]').forEach(li => li.classList.toggle('done', !!done[li.dataset.step]));
    const dn = Object.values(done).filter(Boolean).length;
    $('#start-n').textContent = `${dn} of 6 done`;
    let hid = false;
    try {
        hid = localStorage.getItem('thadathil_start_hide') === '1'
    } catch (e) {}
    $('#home-start').hidden = !ADMIN_MODE || hid || dn === 6;
    /* numbers that open their page */
    const homeStats = [
        [n, 'Members', 'family'],
        [g, 'Generations', 'family'],
        ...(ADMIN_MODE ? [[S.meetups.length, 'Meetups', 'meetups'], [S.programs.length, 'Programs and games', 'programs']] : []),
        [S.gallery.length, 'Drive albums', 'gallery']
    ];
    $('#home-stats').hidden = !ADMIN_MODE;
    $('#home-stats').innerHTML = ADMIN_MODE ? homeStats.map(([a, b, p]) => `<button class="fig" onclick="go('${p}')"><b>${a}</b><span>${b}</span></button>`).join('') : '';
    /* Public homepage keeps the same family content, but never exposes financial data or personal counts. */
    const financePanel = document.querySelector('#p-home .p-fin');
    if (financePanel) financePanel.hidden = !['admin', 'committee'].includes(window.HUB_ROLE);
    const financeNav = document.querySelector('#nav [data-p="fin"]');
    if (financeNav) financeNav.hidden = !['admin', 'committee'].includes(window.HUB_ROLE);
    const nextPanel = $('#home-next');
    if (nextPanel) nextPanel.hidden = !ADMIN_MODE;
    /* next meetup */
    const today = iso(new Date()),
        t0 = new Date(today + 'T00:00'),
        nx = S.meetups.filter(m => m.date >= today).sort((a, b) => a.date.localeCompare(b.date))[0],
        box = $('#home-next');
    box.className = 'next' + (nx ? '' : ' is-empty');
    if (nx) {
        const d = new Date(nx.date + 'T00:00'),
            left = Math.round((d - t0) / 864e5),
            meta = [nx.time && esc(nx.time), nx.venue && esc(nx.venue)].filter(Boolean).join(', ');
        box.innerHTML = `<div class="dcal"><small>${d.toLocaleDateString('en-IN',{month:'short',year:'numeric'})}</small><b>${d.getDate()}</b><span>${d.toLocaleDateString('en-IN',{weekday:'long'})}</span></div>
  <div class="nx-body"><div class="nx-top"><span>Next meetup</span><span class="tag gold">${inDays(left)}</span></div><h3>${esc(nx.title)}</h3>${meta?`<p class="nx-meta">${meta}</p>`:''}${nx.purpose?`<p>${esc(nx.purpose)}</p>`:''}
  <div class="acts"><button class="btn s" onclick="go('programs')">Programs</button><button class="btn g s" onclick="toPoster('meetup','${nx.id}')">Make poster</button><button class="btn g s" onclick="openDlg('meetup','${nx.id}')">Edit</button></div></div>`
    } else box.innerHTML = `<div class="nx-body"><div class="nx-top"><span>Next meetup</span></div><h3>No meetup planned yet</h3><p>Choose a date, venue and purpose. Programs, prizes and the poster follow from it.</p><div class="acts"><button class="btn" onclick="go('meetups');openDlg('meetup')">Plan a meetup</button></div></div>`;
    /* birthdays and anniversaries */
    const c = celebs().slice(0, 5);
    $('#home-cel').innerHTML = c.length ? c.map(x => `<div class="li"><div class="dchip"><b>${x.date.getDate()}</b><small>${x.date.toLocaleDateString('en-IN',{month:'short'})}</small></div><div class="t"><b>${esc(x.label)}</b><span>${x.kind==='birthday'?'Birthday':'Anniversary'}</span></div><span class="ind${x.days===0?' now':''}">${inDays(x.days)}</span></div>`).join('') : '<p class="mut">Add dates of birth and wedding anniversaries to members and they show up here.</p>';
    /* committee */
    const cur = S.committees.find(x => x.cur),
        ps = cur ? S.posts.filter(p => p.cid === cur.id) : [];
    $('#home-com-t').textContent = cur ? `${cur.name}${cur.term?', '+cur.term:''}` : '';
    $('#home-com').innerHTML = ps.length ? ps.slice(0, 7).map(p => `<div class="kv"><span>${esc(p.role)}</span><b>${esc(p.person)||'Not assigned'}</b></div>`).join('') : '<p class="mut">No current committee yet.</p><div class="acts"><button class="btn g s" onclick="go(\'committee\');openDlg(\'committee\')">Create committee</button></div>';
    /* family fund */
    const pct = inc > 0 ? Math.min(100, Math.round(ex / inc * 100)) : 0;
    $('#home-fin').innerHTML = S.fin.length ? `<div class="bal">${inrS(inc-ex)}</div><div class="mut">Balance</div><span class="bar" role="img" aria-label="Spent ${pct}% of income"><i style="width:${pct}%"></i></span><div class="bar-l">${pct}% of income spent</div><div class="kv"><span>Income</span><b class="in-c">${inr(inc)}</b></div><div class="kv"><span>Expense</span><b class="out-c">${inr(ex)}</b></div>` : '<p class="mut">Record contributions, sponsors and expenses to see the balance here.</p><div class="acts"><button class="btn g s" onclick="go(\'fin\');openDlg(\'fin\')">Add entry</button></div>';
    /* family faces */
    const fm = [...S.members].sort((a, b) => (a.gen - b.gen) || a.name.localeCompare(b.name)).slice(0, 8);
    $('#home-fam').innerHTML = fm.length ? `<div class="faces">${fm.map(m=>`<button class="face" onclick="go('profile','${m.id}')" title="${esc(m.name)}">${ph(m)}<span>${esc(m.name.split(' ')[0])}</span></button>`).join('')}</div>${ADMIN_MODE && n>8?`<p class="mut" style="margin:14px 0 0">and ${n-8} more in the family tree</p>`:''}` : '<p class="mut">Add the eldest member first. Children join the tree when you pick their father and mother.</p><div class="acts"><button class="btn g s" onclick="openDlg(\'member\')">Add first member</button></div>'
}

/* family tree + members */
function linkedSpouseIds(m) {
    if (!m) return [];
    const ids = [...(Array.isArray(m.spouseIds) ? m.spouseIds : []), m.spouseId || ''];
    return [...new Set(ids)].filter(id => id && id !== m.id && !!byId(id));
}

function spousesOf(m) {
    if (!m) return [];
    const ids = linkedSpouseIds(m);
    // Preserve older records: infer co-parents as spouses when no explicit link
    // was saved for that relationship. This also recognises more than one co-parent.
    S.members.forEach(child => {
        if ((child.father === m.id || child.mother === m.id) && child.father && child.mother) {
            const partnerId = child.father === m.id ? child.mother : child.father;
            if (partnerId !== m.id && byId(partnerId) && !ids.includes(partnerId)) ids.push(partnerId);
        }
    });
    return ids.map(byId).filter(Boolean);
}

function syncSpouseLinks(member, selectedIds, previousIds = []) {
    const nextIds = [...new Set((selectedIds || []).filter(id => id && id !== member.id && !!byId(id)))];
    const oldIds = [...new Set([...(previousIds || []), ...linkedSpouseIds(member)])];

    oldIds.filter(id => !nextIds.includes(id)).forEach(id => {
        const former = byId(id);
        if (!former) return;
        former.spouseIds = (Array.isArray(former.spouseIds) ? former.spouseIds : []).filter(otherId => otherId !== member.id);
        if (former.spouseId === member.id) former.spouseId = former.spouseIds[0] || '';
    });

    member.spouseIds = nextIds;
    // Keep spouseId for compatibility with older versions of this project.
    member.spouseId = nextIds[0] || '';
    nextIds.forEach(id => {
        const partner = byId(id);
        if (!partner) return;
        partner.spouseIds = [...new Set([...(Array.isArray(partner.spouseIds) ? partner.spouseIds : []), partner.spouseId || '', member.id].filter(Boolean))];
        if (!partner.spouseId) partner.spouseId = member.id;
    });
}

function kidsOf(m) {
    // A child belongs to the parent/couple node if either parent is linked.
    return S.members.filter(c => c.id !== m.id && (c.father === m.id || c.mother === m.id));
}

function siblingsOf(m) {
    if (!m) return [];
    const ids = new Set(Array.isArray(m.siblingIds) ? m.siblingIds : []);
    S.members.forEach(other => {
        if (other.id !== m.id && ((m.father && other.father === m.father) || (m.mother && other.mother === m.mother))) ids.add(other.id);
    });
    return [...ids].filter(id => id !== m.id).map(byId).filter(Boolean);
}

function syncSiblingLinks(member, selectedIds, previousIds = []) {
    const nextIds = [...new Set((selectedIds || []).filter(siblingId => siblingId && siblingId !== member.id && !!byId(siblingId)))];
    const oldIds = [...new Set([...(previousIds || []), ...(Array.isArray(member.siblingIds) ? member.siblingIds : [])])];
    oldIds.filter(siblingId => !nextIds.includes(siblingId)).forEach(siblingId => {
        const sibling = byId(siblingId);
        if (sibling) sibling.siblingIds = (Array.isArray(sibling.siblingIds) ? sibling.siblingIds : []).filter(id => id !== member.id);
    });
    member.siblingIds = nextIds;
    nextIds.forEach(siblingId => {
        const sibling = byId(siblingId);
        if (sibling) sibling.siblingIds = [...new Set([...(Array.isArray(sibling.siblingIds) ? sibling.siblingIds : []), member.id])];
    });
}

function syncChildLinks(member, selectedIds, previousIds = [], parentRole = 'father') {
    const nextIds = [...new Set((selectedIds || []).filter(childId => childId && childId !== member.id && !!byId(childId)))];
    const oldIds = [...new Set([...(previousIds || []), ...kidsOf(member).map(child => child.id)])];
    oldIds.filter(childId => !nextIds.includes(childId)).forEach(childId => {
        const child = byId(childId);
        if (!child) return;
        if (child.father === member.id) child.father = '';
        if (child.mother === member.id) child.mother = '';
    });
    const role = parentRole === 'mother' ? 'mother' : 'father';
    const otherRole = role === 'father' ? 'mother' : 'father';
    nextIds.forEach(childId => {
        const child = byId(childId);
        if (!child) return;
        if (child[otherRole] === member.id) child[otherRole] = '';
        child[role] = member.id;
    });
}

function tnode(m, d = 0, seen = new Set()) {
    // Use one shared Set for the whole render so each person appears once,
    // even when both parents are connected to the same child.
    if (!m || seen.has(m.id)) return '';
    seen.add(m.id);

    const spouses = spousesOf(m);
    const spouseMarkup = spouses.filter(sp => !seen.has(sp.id)).map(sp => {
        seen.add(sp.id);
        return `<span class="amp" aria-label="spouse">♥</span><button type="button" class="tn-person tn-spouse-person" onclick="go('profile','${sp.id}')">${ph(sp)}<span><b>${esc(sp.name)}</b><small>${sp.gen ? 'Generation '+sp.gen+' · ' : ''}${sp.dod ? 'In memory' : (sp.job ? esc(sp.job) : 'View profile')}</small></span></button>`;
    }).join('') + (m.spouse && !spouses.some(sp => sp.name === m.spouse) ? `<span class="amp">♥</span><span class="tn-spouse">${esc(m.spouse)}</span>` : '');

    const k = kidsOf(m).filter(child => !seen.has(child.id));
    const person = `<button type="button" class="tn-person" onclick="go('profile','${m.id}')">${ph(m)}<span><b>${esc(m.name)}</b><small>${m.gen ? 'Generation '+m.gen+' · ' : ''}${m.dod ? 'In memory' : (m.job ? esc(m.job) : 'View profile')}</small></span></button>`;
    return `<li><div class="tn couple-node">${person}${spouseMarkup}</div>${k.length ? `<ul>${k.map(child => tnode(child, d + 1, seen)).join('')}</ul>` : ''}</li>`;
}

function rFamily() {
    const f = S.family;
    $('#fam-t').textContent = `${f.name} family`;
    $('#fam-s').textContent = `${f.tagline}${f.est?' · Since '+f.est:''} · Created by ${f.by}`;

    const hasParent = m => Boolean(byId(m.father) || byId(m.mother));
    const roots = S.members.filter(m => !hasParent(m));
    const rootIds = new Set(roots.map(m => m.id));
    const extraPartnerRoots = new Set();

    // If a root member is the spouse of someone already placed in an
    // ancestor's branch, don't start a second tree for that spouse.
    roots.forEach(m => {
        spousesOf(m).forEach(sp => {
            if (hasParent(sp)) {
                extraPartnerRoots.add(m.id);
            } else if (rootIds.has(sp.id) && String(m.id).localeCompare(String(sp.id)) > 0) {
                // For root-level couples, keep one stable starting point.
                extraPartnerRoots.add(m.id);
            }
        });
    });

    const orderedRoots = roots
        .filter(m => !extraPartnerRoots.has(m.id))
        .sort((a, b) => (+a.gen || 0) - (+b.gen || 0) || a.name.localeCompare(b.name));
    const seen = new Set();
    const nodes = [];

    orderedRoots.forEach(root => {
        if (!seen.has(root.id)) {
            const node = tnode(root, 0, seen);
            if (node) nodes.push(node);
        }
    });

    // Legacy or incomplete records (missing parent IDs or circular links) are
    // still included beneath the same family root instead of creating more trees.
    S.members
        .filter(m => !seen.has(m.id))
        .sort((a, b) => (+a.gen || 0) - (+b.gen || 0) || a.name.localeCompare(b.name))
        .forEach(member => {
            const node = tnode(member, 0, seen);
            if (node) nodes.push(node);
        });

    const linkedChildren = S.members.filter(member => byId(member.father) || byId(member.mother)).length;
    const treeHint = ADMIN_MODE && !linkedChildren
        ? 'No parent links are saved yet. Open Admin → Connect the family tree to preview and apply the diagram links.'
        : ADMIN_MODE
            ? `${linkedChildren} member${linkedChildren === 1 ? '' : 's'} linked to parent records. Some diagram links still need confirmation.`
            : 'One family tree · Click any member to open their profile';
    $('#tree').innerHTML = S.members.length
        ? `<div class="card family-tree-board"><div class="tree"><ul><li><div class="family-tree-root">${esc(f.name || 'Our Family')}<small>${S.members.length} family member${S.members.length === 1 ? '' : 's'}</small></div><ul>${nodes.join('')}</ul></li></ul></div><p class="tree-hint">${esc(treeHint)}</p></div>`
        : empty('Add family members and connect their father, mother and spouse to build the family tree.');
    const gf = $('#gen-f').value,
        l = S.members.filter(m => !gf || String(m.gen) === gf).sort((a, b) => (a.gen - b.gen) || a.name.localeCompare(b.name));
    $('#members').innerHTML = l.length ? l.map(m => `<div class="card"><div class="mem">${ph(m)}<div><h3><a href="#" onclick="go('profile','${m.id}');return false">${esc(m.name)}</a></h3><span class="tag">Gen ${m.gen}</span>${m.dod?' <span class="tag mute">In memory</span>':''}</div></div>
 ${ADMIN_MODE ? `<p class="mut" style="margin:10px 0 0">${m.branch?'🌳 '+esc(m.branch)+'<br>':''}${m.job?'💼 '+esc(m.job)+'<br>':''}${m.edu?'🎓 '+esc(m.edu)+'<br>':''}${m.dob?'🎂 '+fmtD(m.dob):''}${m.phone?'<br>📞 '+esc(m.phone):''}</p>` : ''}${acts('member',m.id,`<button class="btn g s" onclick="go('profile','${m.id}')">Full profile</button>`)}</div>`).join('') : empty('No members here yet.')
}

/* complete member profile and family relationships */
function rProfile() {
    const m = byId(PID), el = $('#profile');
    if (!m) { el.innerHTML = empty('Choose a member from the Family page.'); return; }
    const f = byId(m.father), mo = byId(m.mother), spouses = spousesOf(m);
    const ch = list => list.map(x => `<a class="chip" href="#" onclick="go('profile','${x.id}');return false">${esc(x.name)}</a>`).join('') || '—';
    const gp = [[f && byId(f.father),'Paternal grandfather'],[f && byId(f.mother),'Paternal grandmother'],[mo && byId(mo.father),'Maternal grandfather'],[mo && byId(mo.mother),'Maternal grandmother']].filter(x => x[0]);
    const sib = siblingsOf(m);
    const kids = kidsOf(m), grandkids = kids.flatMap(k => kidsOf(k)).filter((x,i,a) => a.findIndex(y => y.id === x.id) === i);
    const dl = (label, value) => value ? `<div><small>${label}</small><b>${value}</b></div>` : '';
    const personal = ADMIN_MODE ? `<div class="card dl profile-details" style="margin-top:16px">${dl('Date of birth',fmtD(m.dob))}${dl('DOB entry needing review',esc(m.dobRaw))}${dl('Age / lifespan',m.dob ? (m.dod ? 'Lived '+age(m)+' years' : 'Age '+age(m)) : '')}${dl('Date of death',fmtD(m.dod))}${dl('Death date entry needing review',esc(m.dodRaw))}${dl('Gender',esc(m.gender))}${dl('Marital status',esc(m.marital))}${dl('Education',esc(m.edu))}${dl('Occupation',esc(m.job))}${dl('Phone',esc(m.phone))}${dl('WhatsApp',esc(m.whatsapp))}${dl('Email',esc(m.email))}${dl('Place',esc(m.place))}${dl('Full address',esc(m.address))}${dl('Family branch',esc(m.branch))}${dl('Wedding anniversary',fmtD(m.ann))}${dl('Anniversary entry needing review',esc(m.annRaw))}${dl('Other sibling details',esc(m.sibs))}</div>` : '';
    el.innerHTML = `<div class="card pf-top">${m.photo?`<img class="pf-ph" src="${m.photo}" alt="${esc(m.name)}">`:`<div class="pf-ph ph">${esc((m.name||'?')[0]).toUpperCase()}</div>`}<div><span class="tag">Generation ${esc(m.gen)}</span>${m.dod?' <span class="tag mute">In loving memory</span>':''}<h2 style="margin:6px 0">${esc(m.name)}</h2>${ADMIN_MODE && m.about?`<p>${esc(m.about)}</p>`:''}<div class="acts"><button class="btn g s family-editor-action" onclick="openDlg('member','${m.id}')">Edit family details</button>${ADMIN_MODE && m.dob&&!m.dod?`<button class="btn g s" onclick="toPoster('birthday','${m.id}')">Birthday poster</button>`:''}${ADMIN_MODE && m.ann?`<button class="btn g s" onclick="toPoster('anniversary','${m.id}')">Anniversary poster</button>`:''}</div></div></div>
    ${personal}
    <div class="card" style="margin-top:16px"><h3>Immediate family</h3><div class="kv"><span>Father</span><b>${f?ch([f]):'—'}</b></div><div class="kv"><span>Mother</span><b>${mo?ch([mo]):'—'}</b></div><div class="kv"><span>${spouses.length + (m.spouse && !spouses.some(sp => sp.name === m.spouse) ? 1 : 0) > 1 ? 'Spouses' : 'Spouse'}</span><b>${spouses.length ? ch(spouses) + (m.spouse && !spouses.some(sp => sp.name === m.spouse) ? ' ' + esc(m.spouse) : '') : (esc(m.spouse)||'—')}</b></div><div class="kv"><span>Children</span><b>${ch(kids)}</b></div><div class="kv"><span>Siblings</span><b>${ch(sib)}</b></div><div class="kv"><span>Grandchildren</span><b>${ch(grandkids)}</b></div></div>
    <div class="card" style="margin-top:16px"><h3>Grandparents</h3>${gp.length?gp.map(([g,t])=>`<div class="kv"><span>${t}</span><b>${ch([g])}</b></div>`).join(''):'<p class="mut">Add this member’s parents and their parents to show grandparents automatically.</p>'}</div>`;
}

/* committees */
function comBlock(c) {
    const ps = S.posts.filter(p => p.cid === c.id).sort((a, b) => (a.order ?? Number.MAX_SAFE_INTEGER) - (b.order ?? Number.MAX_SAFE_INTEGER));
    return `<div class="com-head"><div><h3>${esc(c.name)}</h3><span class="mut">${esc(c.term)}</span></div>${acts('committee',c.id)}</div>
 <div class="grid">${ps.map(p=>`<div class="card role"><h3>${esc(p.role)}</h3><p style="margin:6px 0 0;font-weight:800">${esc(p.person)||'<span class="mut">Not assigned</span>'}</p><p class="mut">${p.phone?'📞 '+esc(p.phone):''}</p>${acts('post',p.id)}</div>`).join('')||empty('No posts yet.')}</div>`
}

function rCommittee() {
    const cur = S.committees.filter(c => c.cur),
        prev = S.committees.filter(c => !c.cur);
    const standardPreview = `<div class="card"><h3>Standard committee positions</h3><p class="mut">Create and save a committee marked as current. The six standard positions will be added automatically, then you can edit each post to assign a person.</p><div class="acts"><button class="btn" onclick="openDlg('committee')">+ Create current committee</button></div><div class="grid">${STANDARD_COMMITTEE_ROLES.map(role => `<div class="card role"><h3>${esc(role)}</h3><p class="mut">Not assigned</p></div>`).join('')}</div></div>`;
    $('#com-cur').innerHTML = cur.length ? cur.map(c => `<div class="card cur">${comBlock(c)}</div>`).join('') : `${empty('No current committee has been saved yet.')}${standardPreview}`;
    $('#com-prev').innerHTML = prev.length ? prev.map(c => `<details class="card"><summary>${esc(c.name)} <span class="mut">${esc(c.term)} · ${S.posts.filter(p=>p.cid===c.id).length} posts</span></summary>${comBlock(c)}</details>`).join('') : '<p class="mut">Older committees (1st, 2nd...) appear here.</p>'
}

function rMeetups() {
    $('#meet-list').innerHTML = S.meetups.length ? [...S.meetups].sort((a, b) => b.date.localeCompare(a.date)).map(m => `<div class="card mt"><h3>${esc(m.title)}</h3><p class="mut">📅 ${fmtD(m.date)} ${esc(m.time)}<br>📍 ${esc(m.venue)}</p><p><b>Purpose:</b> ${esc(m.purpose)}</p><p class="mut">${S.programs.filter(p=>p.mid===m.id).length} programs, games &amp; gifts planned</p>${acts('meetup',m.id,`<button class="btn g s" onclick="$('#prog-f').value='${m.id}';go('programs')">Programs</button><button class="btn g s" onclick="toPoster('meetup','${m.id}')">Poster</button>`)}</div>`).join('') : empty('No meetups yet. Plan the first gathering.')
}

function rPrograms() {
    const sel = $('#prog-f'),
        v = sel.value;
    sel.innerHTML = '<option value="">All meetups</option>' + S.meetups.map(m => `<option value="${m.id}">${esc(m.title)}</option>`).join('');
    sel.value = S.meetups.some(m => m.id === v) ? v : '';
    const ms = S.meetups.filter(m => !sel.value || m.id === sel.value).sort((a, b) => b.date.localeCompare(a.date));
    $('#prog-list').innerHTML = ms.length ? ms.map(m => {
        const ps = S.programs.filter(p => p.mid === m.id);
        return `<div class="grp"><h3>${esc(m.title)}</h3><span class="mut">${fmtD(m.date)}</span></div><div class="grid">${ps.map(p=>`<div class="card"><span class="tag">${ICO[p.cat]} ${p.cat}</span><h3 style="font-size:19px;margin-top:8px">${esc(p.title)}</h3><p class="mut">${p.time?'🕙 '+esc(p.time):''}${p.incharge?' · In charge: '+esc(p.incharge):''}</p>${p.details?`<p>${esc(p.details)}</p>`:''}${p.reward?`<p><b>🏆 Prize / gift:</b> ${esc(p.reward)}</p>`:''}${p.sponsor?`<p class="mut">Sponsored by ${esc(p.sponsor)}</p>`:''}${acts('program',p.id)}</div>`).join('')||empty('Nothing added for this meetup yet.')}</div>`
    }).join('') : empty('Plan a meetup first, then add its programs, games, prizes and gifts here.')
}

function rFin() {
    const inc = S.fin.filter(f => f.type !== 'Expense').reduce((a, f) => a + +f.amt, 0),
        sp = S.fin.filter(f => f.type === 'Sponsor').reduce((a, f) => a + +f.amt, 0),
        ex = S.fin.filter(f => f.type === 'Expense').reduce((a, f) => a + +f.amt, 0);
    $('#fin-stats').innerHTML = [
        [inc, 'Total income', 'in-c'],
        [ex, 'Total expense', 'out-c'],
        [inc - ex, 'Balance', ''],
        [sp, 'From sponsors', '']
    ].map(([a, b, c]) => `<div class="card stat"><b class="${c}">${inr(a)}</b><span>${b}</span></div>`).join('');
    $('#fin-body').innerHTML = S.fin.length ? [...S.fin].sort((a, b) => b.date.localeCompare(a.date)).map(f => `<tr><td>${fmtD(f.date)}</td><td>${f.type}</td><td>${esc(f.title)}<div class="mut">${esc(f.note)}</div></td><td>${esc(mname(f.mid))||'General'}</td><td class="${f.type==='Expense'?'out-c':'in-c'}">${f.type==='Expense'?'−':'+'}${inr(f.amt)}</td><td style="white-space:nowrap"><button class="btn g s" onclick="openDlg('fin','${f.id}')">Edit</button> <button class="btn g s d" onclick="del('fin','${f.id}')">✕</button></td></tr>`).join('') : '<tr><td colspan="6" class="mut">No entries yet.</td></tr>'
}

function excelColumn(index) {
    let value = index + 1, name = '';
    while (value) { const remainder = (value - 1) % 26; name = String.fromCharCode(65 + remainder) + name; value = Math.floor((value - 1) / 26); }
    return name;
}
const xmlEscape = value => String(value ?? '').replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'}[char]));
function makeXlsxBlob(rows, sheetName) {
    const encoder = new TextEncoder();
    const cellXml = (value, rowIndex, colIndex) => {
        const ref = `${excelColumn(colIndex)}${rowIndex + 1}`;
        return typeof value === 'number' && Number.isFinite(value)
            ? `<c r="${ref}"><v>${value}</v></c>`
            : `<c r="${ref}" t="inlineStr"><is><t xml:space="preserve">${xmlEscape(value)}</t></is></c>`;
    };
    const sheetRows = rows.map((row, rowIndex) => `<row r="${rowIndex + 1}">${row.map((value, colIndex) => cellXml(value, rowIndex, colIndex)).join('')}</row>`).join('');
    const lastCell = `${excelColumn(Math.max(0, ...rows.map(row => row.length - 1)))}${Math.max(1, rows.length)}`;
    const files = [
        ['[Content_Types].xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>'],
        ['_rels/.rels', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>'],
        ['xl/workbook.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="${xmlEscape(sheetName)}" sheetId="1" r:id="rId1"/></sheets></workbook>`],
        ['xl/_rels/workbook.xml.rels', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>'],
        ['xl/worksheets/sheet1.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><dimension ref="A1:${lastCell}"/><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><sheetFormatPr defaultRowHeight="15"/><sheetData>${sheetRows}</sheetData><autoFilter ref="A1:${lastCell}"/></worksheet>`]
    ].map(([name, xml]) => ({name:encoder.encode(name), data:encoder.encode(xml)}));
    const crc32 = bytes => {
        let crc = 0xffffffff;
        for (const byte of bytes) { crc ^= byte; for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0); }
        return (crc ^ 0xffffffff) >>> 0;
    };
    const localParts = [], centralParts = [];
    let offset = 0;
    for (const file of files) {
        const crc = crc32(file.data), local = new Uint8Array(30 + file.name.length), lv = new DataView(local.buffer);
        lv.setUint32(0, 0x04034b50, true); lv.setUint16(4, 20, true); lv.setUint16(6, 0, true); lv.setUint16(8, 0, true);
        lv.setUint16(10, 0, true); lv.setUint16(12, 0x21, true); lv.setUint32(14, crc, true);
        lv.setUint32(18, file.data.length, true); lv.setUint32(22, file.data.length, true); lv.setUint16(26, file.name.length, true); lv.setUint16(28, 0, true);
        local.set(file.name, 30); localParts.push(local, file.data);
        const central = new Uint8Array(46 + file.name.length), cv = new DataView(central.buffer);
        cv.setUint32(0, 0x02014b50, true); cv.setUint16(4, 20, true); cv.setUint16(6, 20, true); cv.setUint16(8, 0, true); cv.setUint16(10, 0, true);
        cv.setUint16(12, 0, true); cv.setUint16(14, 0x21, true); cv.setUint32(16, crc, true);
        cv.setUint32(20, file.data.length, true); cv.setUint32(24, file.data.length, true); cv.setUint16(28, file.name.length, true);
        cv.setUint16(30, 0, true); cv.setUint16(32, 0, true); cv.setUint16(34, 0, true); cv.setUint16(36, 0, true);
        cv.setUint32(38, 0, true); cv.setUint32(42, offset, true); central.set(file.name, 46); centralParts.push(central);
        offset += local.length + file.data.length;
    }
    const centralSize = centralParts.reduce((total, part) => total + part.length, 0), end = new Uint8Array(22), ev = new DataView(end.buffer);
    ev.setUint32(0, 0x06054b50, true); ev.setUint16(4, 0, true); ev.setUint16(6, 0, true);
    ev.setUint16(8, files.length, true); ev.setUint16(10, files.length, true); ev.setUint32(12, centralSize, true); ev.setUint32(16, offset, true); ev.setUint16(20, 0, true);
    return new Blob([...localParts, ...centralParts, end], {type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'});
}
function downloadBlob(blob, filename) {
    const url = URL.createObjectURL(blob), link = document.createElement('a');
    link.href = url; link.download = filename; document.body.append(link); link.click(); link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
}
function requireExportRole() {
    if (['admin','committee'].includes(window.HUB_ROLE)) return true;
    alert('Only administrators and committee members can export this information.');
    return false;
}
// Family exports intentionally contain public names and relationships only.
function getFamilyExportRows() {
    const members = [...S.members].sort((a,b) => (+a.gen || 0) - (+b.gen || 0) || a.name.localeCompare(b.name));
    return [['Member','Generation','Father','Mother','Spouse(s)'], ...members.map(member => {
        const spouses = spousesOf(member).map(spouse => spouse.name);
        if (member.spouse && !spouses.includes(member.spouse)) spouses.push(member.spouse);
        return [member.name, Number(member.gen) || '', byId(member.father)?.name || '', byId(member.mother)?.name || '', spouses.join(', ')];
    })];
}
function getFinanceExportRows() {
    return [['Date','Type','Details','Meetup','Amount (INR)','Note'], ...[...S.fin].sort((a,b) => String(b.date || '').localeCompare(String(a.date || '')))
        .map(entry => [entry.date || '', entry.type || '', entry.title || '', mname(entry.mid) || 'General', Number(entry.amt) || 0, entry.note || ''])];
}
function printExport(title, body, orientation = 'portrait') {
    const popup = window.open('', '_blank');
    if (!popup) { alert('Allow pop-ups for this site to create the PDF.'); return; }
    popup.document.open();
    popup.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>${xmlEscape(title)}</title><style>
      @page{size:${orientation};margin:14mm}*{box-sizing:border-box}body{font:12px Arial,sans-serif;color:#162b20;margin:0}h1{font:700 25px Georgia,serif;color:#104d38;margin:0 0 6px}p{color:#5c6d62;margin:0 0 18px}.print-table{width:100%;border-collapse:collapse;font-size:11px}.print-table th,.print-table td{border:1px solid #bccbbf;padding:7px;text-align:left;vertical-align:top}.print-table th{background:#e7efe8}.tree{width:100%}.tree ul{display:block;list-style:none;margin:8px 0 0 17px;padding:0 0 0 13px;border-left:1px solid #a9b9ad}.tree>ul{margin:0;padding:0;border:0}.tree>ul>li>ul{margin:10px 0 0;padding:0;border:0}.tree li{margin:7px 0;break-inside:avoid}.couple-node{display:inline-flex;align-items:center;flex-wrap:wrap;gap:8px;padding:6px 9px;border:1px solid #b7c7ba;border-radius:8px;background:#f8faf8}.family-tree-root{display:inline-flex;flex-direction:column;padding:10px 14px;border-radius:8px;background:#104d38;color:white;font-weight:bold}.family-tree-root small{font-size:10px;font-weight:normal}.print-person{display:inline-flex;flex-direction:column;gap:2px;padding:3px 5px}.print-person small{font-size:9px;color:#5c6d62}.amp{color:#a25540;padding:0 2px}.tn-spouse{color:#5c6d62}.av{display:none!important}tr{break-inside:avoid}
    </style></head><body><h1>${xmlEscape(title)}</h1><p>Generated ${xmlEscape(new Date().toLocaleDateString('en-IN'))} · THADATHIL Family Hub</p>${body}</body></html>`);
    popup.document.close();
    setTimeout(() => { popup.focus(); popup.print(); }, 350);
}
function safeExportTreeMarkup() {
    const hasParent = member => Boolean(byId(member.father) || byId(member.mother));
    const roots = S.members.filter(member => !hasParent(member)), rootIds = new Set(roots.map(member => member.id)), extraPartnerRoots = new Set();
    roots.forEach(member => spousesOf(member).forEach(spouse => {
        if (hasParent(spouse)) extraPartnerRoots.add(member.id);
        else if (rootIds.has(spouse.id) && String(member.id).localeCompare(String(spouse.id)) > 0) extraPartnerRoots.add(member.id);
    }));
    const ordered = roots.filter(member => !extraPartnerRoots.has(member.id)).sort((a,b) => (+a.gen || 0) - (+b.gen || 0) || a.name.localeCompare(b.name));
    const seen = new Set();
    const node = member => {
        if (!member || seen.has(member.id)) return '';
        seen.add(member.id);
        const person = `<span class="print-person"><b>${esc(member.name)}</b><small>Generation ${esc(member.gen || '')}</small></span>`;
        const spouses = spousesOf(member).filter(spouse => !seen.has(spouse.id)).map(spouse => {
            seen.add(spouse.id);
            return `<span class="amp">♥</span><span class="print-person"><b>${esc(spouse.name)}</b><small>Generation ${esc(spouse.gen || '')}</small></span>`;
        }).join('') + (member.spouse && !spousesOf(member).some(spouse => spouse.name === member.spouse) ? `<span class="amp">♥</span><span class="tn-spouse">${esc(member.spouse)}</span>` : '');
        const children = kidsOf(member).filter(child => !seen.has(child.id));
        return `<li><div class="couple-node">${person}${spouses}</div>${children.length ? `<ul>${children.map(node).join('')}</ul>` : ''}</li>`;
    };
    const nodes = ordered.map(node).join('');
    const remaining = S.members.filter(member => !seen.has(member.id)).sort((a,b) => (+a.gen || 0) - (+b.gen || 0) || a.name.localeCompare(b.name)).map(node).join('');
    return `<div class="tree"><ul><li><div class="family-tree-root">${esc(S.family.name || 'Our Family')}<small>${S.members.length} family members</small></div><ul>${nodes}${remaining}</ul></li></ul></div>`;
}
window.exportFamilyTreeXlsx = () => {
    if (!requireExportRole()) return;
    downloadBlob(makeXlsxBlob(getFamilyExportRows(), 'Family Tree'), 'thadathil-family-tree.xlsx');
};
window.exportFinanceXlsx = () => {
    if (!requireExportRole()) return;
    downloadBlob(makeXlsxBlob(getFinanceExportRows(), 'Finance'), 'thadathil-family-finance.xlsx');
};
window.exportFamilyTreePdf = () => {
    if (!requireExportRole()) return;
    printExport('Family Tree', safeExportTreeMarkup(), 'portrait');
};
window.exportFinancePdf = () => {
    if (!requireExportRole()) return;
    const rows = getFinanceExportRows();
    const table = `<table class="print-table"><thead><tr>${rows[0].map(header => `<th>${esc(header)}</th>`).join('')}</tr></thead><tbody>${rows.slice(1).map(row => `<tr>${row.map((value,index) => `<td>${index === 4 ? 'INR ' + Number(value).toLocaleString('en-IN') : esc(value)}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
    printExport('Family Finance', table, 'landscape');
};

function rCel() {
    const c = celebs();
    $('#cel-list').innerHTML = c.length ? c.map(x => `<div class="card cel"><div><span class="tag">${x.kind==='birthday'?'🎂 Birthday':'💍 Anniversary'}</span><h3 style="font-size:18px;margin-top:6px">${esc(x.label)}</h3><div class="mut">${fmtD(iso(x.date))}</div>${ADMIN_MODE ? `<button class="btn g s" style="margin-top:8px" onclick="toPoster('${x.kind}','${x.m.id}')">Make poster</button>` : ''}</div><div class="days">${x.days===0?'🎉':x.days}<small>${x.days===0?'today':'days'}</small></div></div>`).join('') : empty('Add dates of birth and anniversaries to members.')
}

function rGallery() {
    const notice = $('#gallery-storage-notice');
    if (notice) notice.hidden = !!window.FIREBASE_STORAGE_ENABLED;
    const sel = $('#gal-f'),
        v = sel.value,
        al = [...new Set(S.gallery.map(g => g.album))];
    sel.innerHTML = '<option value="">All albums</option>' + al.map(a => `<option>${esc(a)}</option>`).join('');
    sel.value = al.includes(v) ? v : '';
    const l = S.gallery.filter(g => !sel.value || g.album === sel.value);
    $('#gal-list').innerHTML = l.length ? l.map(g => `<figure class="card gal"><img src="${g.photo || ''}" alt="${esc(g.title)}" loading="lazy"><figcaption><span class="tag">${esc(g.album)}</span><h3>${esc(g.title)}</h3>${g.note?`<p>${esc(g.note)}</p>`:''}${acts('gallery',g.id)}</figcaption></figure>`).join('') : empty('No family photos yet. Add the first photo to the gallery.')
}

/* ---------- poster studio ---------- */
const TH = [
    ['Backwater green', '#0e4d38', '#093626'],
    ['Royal blue', '#1560a8', '#0f4c8a'],
    ['Navy', '#0e2f5a', '#08203f'],
    ['Maroon', '#8a1c2b', '#5e1120'],
    ['Purple', '#5a2d9c', '#3d1d70']
];

function toPoster(t, id) {
    $('#pz-type').value = t;
    go('poster');
    fillItems(false, id)
}

function fillItems(keep, pick) {
    const t = $('#pz-type').value,
        s = $('#pz-item'),
        v = pick || (keep && s.value),
        l = t === 'meetup' ? S.meetups.map(m => [m.id, m.title]) : S.members.filter(m => t === 'birthday' ? m.dob && !m.dod : m.ann).map(m => [m.id, m.name]);
    s.innerHTML = l.map(([a, b]) => `<option value="${a}">${esc(b)}</option>`).join('') || '<option value="">— nothing available —</option>';
    if (v && l.some(x => x[0] === v)) s.value = v;
    draw()
}
const L = src => new Promise(r => {
    if (!src) return r(null);
    const i = new Image();
    i.onload = () => r(i);
    i.onerror = () => r(null);
    i.src = src
});

function wrap(x, t, cx, y, w, lh, max) {
    const ws = String(t || '').split(' ');
    let l = '',
        n = 0;
    for (const q of ws) {
        const tt = l + q + ' ';
        if (x.measureText(tt).width > w && l) {
            if (++n >= max) {
                x.fillText(l.trim() + '…', cx, y);
                return y + lh
            }
            x.fillText(l.trim(), cx, y);
            y += lh;
            l = q + ' '
        } else l = tt
    }
    x.fillText(l.trim(), cx, y);
    return y + lh
}

function heart(x, cx, cy, s) {
    x.beginPath();
    x.moveTo(cx, cy + s * .35);
    x.bezierCurveTo(cx - s, cy - s * .3, cx - s * .5, cy - s, cx, cy - s * .4);
    x.bezierCurveTo(cx + s * .5, cy - s, cx + s, cy - s * .3, cx, cy + s * .35);
    x.fill()
}

function spark(x, cx, cy, r) {
    x.beginPath();
    x.moveTo(cx, cy - r);
    x.quadraticCurveTo(cx, cy, cx + r, cy);
    x.quadraticCurveTo(cx, cy, cx, cy + r);
    x.quadraticCurveTo(cx, cy, cx - r, cy);
    x.quadraticCurveTo(cx, cy, cx, cy - r);
    x.fill()
}

function dots(x, x0, y0, c, r, g) {
    for (let i = 0; i < c; i++)
        for (let j = 0; j < r; j++) {
            x.beginPath();
            x.arc(x0 + i * g, y0 + j * g, 4.5, 0, 7);
            x.fill()
        }
}

function deco(x, F) {
    x.fillStyle = F;
    x.strokeStyle = F;
    [
        [155, 158, 44],
        [212, 130, 20],
        [193, 186, 14],
        [922, 920, 50],
        [885, 890, 18],
        [866, 943, 20],
        [957, 343, 16],
        [122, 737, 16]
    ].forEach(a => spark(x, ...a));
    dots(x, 858, 14, 8, 2, 29);
    dots(x, 1007, 102, 3, 5, 29);
    dots(x, 14, 858, 3, 5, 29);
    dots(x, 14, 1005, 8, 2, 29);
    x.lineWidth = 2.5;
    x.beginPath();
    x.moveTo(122, 330);
    x.lineTo(122, 735);
    x.moveTo(957, 360);
    x.lineTo(957, 748);
    x.stroke()
}

function rsq(x, i, px, py, s, ch) {
    const r = s * .09;
    x.save();
    x.beginPath();
    x.roundRect(px, py, s, s, r);
    x.clip();
    if (i) {
        const k = Math.max(s / i.width, s / i.height);
        x.drawImage(i, px + s / 2 - i.width * k / 2, py + s / 2 - i.height * k / 2, i.width * k, i.height * k)
    } else {
        x.fillStyle = '#ffffff30';
        x.fillRect(px, py, s, s);
        x.fillStyle = '#fff';
        x.font = `800 ${s*.45}px "Playfair Display",serif`;
        x.textAlign = 'center';
        x.fillText(ch, px + s / 2, py + s * .65)
    }
    x.restore();
    x.strokeStyle = '#fff';
    x.lineWidth = 14;
    x.beginPath();
    x.roundRect(px - 7, py - 7, s + 14, s + 14, r + 7);
    x.stroke()
}
async function draw() {
    const cv = $('#cv');
    if (!cv) return;
    const x = cv.getContext('2d');
    try {
        await Promise.all([document.fonts.load('100px "Great Vibes"'), document.fonts.load('800 150px "Playfair Display"'), document.fonts.load('800 40px "Playfair Display"'), document.fonts.load('800 30px "Nunito Sans"')])
    } catch (e) {}
    const W = 1080,
        C = 540,
        T = TH[+$('#pz-theme').value || 0],
        ty = $('#pz-type').value,
        id = $('#pz-item').value,
        F = '#fff',
        SER = '"Playfair Display",Georgia,serif',
        SAN = '"Nunito Sans",Arial,sans-serif',
        SCR = '"Great Vibes","Brush Script MT",cursive',
        handle = S.family.handle || ('@' + S.family.name.toLowerCase().replace(/\s+/g, '') + '_family');
    const g = x.createLinearGradient(0, 0, W, W);
    g.addColorStop(0, T[1]);
    g.addColorStop(1, T[2]);
    x.fillStyle = g;
    x.fillRect(0, 0, W, W);
    deco(x, F);
    const tx = (t, y, f, sp, cx = C) => {
        x.font = f;
        x.fillStyle = F;
        x.textAlign = 'center';
        x.fillText(sp ? t.split('').join(' ') : t, cx, y)
    };
    const fs = (t, f, st, w) => {
        x.font = `${f} ${st}px ${SER}`;
        return Math.min(st, st * w / x.measureText(t).width)
    };
    const script = (t, y, w, max) => {
        x.font = `${max}px ${SCR}`;
        tx(t, y, `${Math.min(max,max*w/x.measureText(t).width)}px ${SCR}`)
    };
    const lines = (y1, y2, a = 320, b = 760) => {
        x.strokeStyle = F;
        x.lineWidth = 2;
        x.beginPath();
        x.moveTo(a, y1);
        x.lineTo(b, y1);
        x.moveTo(a, y2);
        x.lineTo(b, y2);
        x.stroke()
    };
    const m = ty === 'meetup' ? S.meetups.find(q => q.id === id) : byId(id),
        foot = () => tx(handle, 1040, '600 26px ' + SAN, 1);
    if (!m) {
        tx('Add details to create this poster', 540, '700 34px ' + SAN);
        foot();
        return
    }
    if (ty === 'birthday') {
        const i = await L(m.photo),
            o = nextOcc(m.dob);
        tx('HAPPY', 140, '800 36px ' + SAN, 1);
        rsq(x, i, 298, 328, 462, m.name[0].toUpperCase());
        x.save();
        x.shadowColor = 'rgba(0,0,0,.28)';
        x.shadowBlur = 8;
        x.shadowOffsetY = 2;
        // Use the same Great Vibes script style and shared vertical alignment as Anniversary.
        script('Birthday', 292, 700, 240);
        x.restore();
        lines(838, 935);
        tx(m.name, 905, `${fs(m.name,400,56,400)}px ${SER}`.replace(/^/, '400 '));
        if (o) tx(o.date.toLocaleDateString('en-IN',{day:'numeric',month:'long'}), 988, '600 28px ' + SAN)
    } else if (ty === 'anniversary') {
        const [a, b] = await Promise.all([L(m.photo), L(m.sphoto)]), o = nextOcc(m.ann);
        tx('HAPPY', 140, '800 36px ' + SAN, 1);
        rsq(x, a, 160, 345, 360, m.name[0].toUpperCase());
        rsq(x, b, 560, 345, 360, (m.spouse || '?')[0].toUpperCase());
        x.fillStyle = T[1];
        x.beginPath();
        x.arc(540, 525, 54, 0, 7);
        x.fill();
        x.strokeStyle = F;
        x.lineWidth = 5;
        x.stroke();
        x.fillStyle = F;
        heart(x, 540, 528, 34);
        script('Anniversary', 292, 680, 240);
        const nm = m.name + (m.spouse ? ' & ' + m.spouse : '');
        lines(790, 905, 240, 840);
        tx(nm, 862, `400 ${fs(nm,400,54,560)}px ${SER}`);
        if (o) {
            tx(o.date.toLocaleDateString('en-IN', {
                day: 'numeric',
                month: 'long'
            }), 1000, '600 24px ' + SAN)
        }
    } else {
        const pr = S.programs.filter(p => p.mid === m.id && p.cat === 'Program').slice(0, 4),
            d = new Date(m.date + 'T00:00');
        tx(`${S.family.name} FAMILY`, 140, '800 34px ' + SAN, 1);
        script('Family Meetup', 300, 640, 240);
        x.fillStyle = '#ffffff1c';
        x.beginPath();
        x.roundRect(150, 365, 780, 390, 40);
        x.fill();
        x.strokeStyle = F;
        x.lineWidth = 8;
        x.stroke();
        tx(String(d.getDate()), 560, '400 170px ' + SER, 0, 335);
        tx(d.toLocaleDateString('en-IN', {
            month: 'short',
        }).toUpperCase(), 615, '800 30px ' + SAN, 1, 335);
        tx(m.time || '', 668, '700 30px ' + SAN, 0, 335);
        if (m.venue) tx(m.venue, 718, `600 ${fs(m.venue,600,26,300)}px ${SER}`, 0, 335);
        x.strokeStyle = '#ffffff88';
        x.lineWidth = 2;
        x.beginPath();
        x.moveTo(520, 410);
        x.lineTo(520, 710);
        x.stroke();
        x.textAlign = 'left';
        x.fillStyle = F;
        if (pr.length) {
            x.font = '800 24px ' + SAN;
            x.fillText('P R O G R A M M E', 565, 425);
            pr.forEach((p, k) => {
                x.font = '700 28px ' + SAN;
                x.fillText(`${p.time?p.time+' · ':''}${p.title}`, 565, 490 + k * 62, 340)
            })
        } else {
            x.font = 'italic 600 30px ' + SER;
            wrap(x, m.purpose || '', 565, 440, 340, 44, 6)
        }
        x.textAlign = 'center';
        const big = (x.font = `400 48px ${SER}`, x.measureText(m.title).width > 440);
        lines(805, 935);
        x.font = `400 48px ${SER}`;
        wrap(x, m.title, C, big ? 860 : 882, 440, 56, 2);
        if (pr.length && m.purpose) {
            x.font = 'italic 600 26px ' + SER;
            wrap(x, m.purpose, C, 988, 760, 34, 1)
        }
    }
    foot()
}
$('#pz-dl').onclick = () => {
    const a = document.createElement('a');
    a.download = `${S.family.name}-${$('#pz-type').value}-poster.png`;
    a.href = $('#cv').toDataURL('image/png');
    a.click()
};

/* ---------- theme toggle + start ---------- */
(function() {
    const d = document.documentElement;
    try {
        const t = localStorage.getItem('thadathil_theme');
        if (t) d.dataset.theme = t
    } catch (e) {}
    $('#tgl').onclick = () => {
        const dark = d.dataset.theme ? d.dataset.theme === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches,
            n = dark ? 'light' : 'dark';
        d.dataset.theme = n;
        try {
            localStorage.setItem('thadathil_theme', n)
        } catch (e) {}
    }
})();
const startupPage = location.hash.slice(1);
go(HUB_PAGES.includes(startupPage) && !['fin','meetups','programs','poster','admin'].includes(startupPage) ? startupPage : 'home', undefined, false);
