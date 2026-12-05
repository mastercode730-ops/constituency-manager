const XLSX = require('xlsx');

// Known spelling variants for Haryana Districts in INLD spreadsheets
const DISTRICT_ALIASES = {
  'gurgaon': 'gurugram',
  'nuh mewat': 'nuh',
  'mewat (nuh)': 'nuh',
  'mewat': 'nuh',
  'charkhi-dadri': 'charkhi dadri',
  'charkhidadri': 'charkhi dadri',
  'yamunanagar': 'yamunanagar',
  'yamuna nagar': 'yamunanagar',
  'riwari': 'rewari',
  'mahendergarh': 'mahendragarh',
  'mohindergarh': 'mahendragarh',
  'sonepat': 'sonipat',
  'hissar': 'hisar'
};

// Placeholder district strings meaning "not entered / outside Haryana"
const IGNORED_DISTRICTS = new Set([
  '', '(जिला दर्ज नहीं)', 'जिला दर्ज नहीं', 'अन्य (हरियाणा से बाहर)',
  'अन्य (जाँच चाहिए)', 'out of state', 'other', 'n/a', '-'
]);

// Known Party Cell aliases between INLD Main Data sheet and master_cells
const CELL_ALIASES = {
  'backward classes cell': 'BC Cell',
  'bc cell': 'BC Cell',
  'yuva cell': 'Youth Cell',
  'youth cell': 'Youth Cell',
  'doctors cell': 'Medical Cell',
  'medical cell': 'Medical Cell',
  'tapriwas cell': 'Vimukat & Tapriwas Cell',
  'vimukat & tapriwas cell': 'Vimukat & Tapriwas Cell',
  'inld-iso cell': 'Student Cell (ISO)',
  'iso cell': 'Student Cell (ISO)',
  'student cell (iso)': 'Student Cell (ISO)'
};

// Unit / Level normalization (इकाई -> master_posts.level)
const LEVEL_ALIASES = {
  'assembly': 'Halka',
  'halka': 'Halka',
  'vidhan sabha': 'Vidhan Sabha',
  'assembly zone': 'Zone',
  'zone': 'Zone',
  'district': 'District',
  'dist': 'District',
  'state': 'State',
  'national': 'National',
  'parliamentary board': 'State',
  'booth': 'Booth',
  'cell': 'Cell',
  'city': 'City',
  '(दर्ज नहीं)': '',
  'दर्ज नहीं': ''
};

// Common Hindi-only post names -> English canonical designation
const HINDI_POST_MAP = {
  'प्रदेश अध्यक्ष': 'President',
  'अध्यक्ष': 'President',
  'प्रधान': 'President',
  'जिला अध्यक्ष': 'President',
  'जिला प्रधान': 'President',
  'हल्का प्रधान': 'President',
  'हल्का अध्यक्ष': 'President',
  'वरिष्ठ उपाध्यक्ष': 'Senior Vice President',
  'वरिष्ठ उपप्रधान': 'Senior Vice President',
  'वरिष्ट उपप्रधान': 'Senior Vice President',
  'उपाध्यक्ष': 'Vice President',
  'उपप्रधान': 'Vice President',
  'उप प्रधान': 'Vice President',
  'प्रधान महासचिव': 'General Secretary',
  'महासचिव': 'General Secretary',
  'जिला महासचिव': 'General Secretary',
  'संगठन सचिव': 'Organizing Secretary',
  'संयुक्त सचिव': 'Joint Secretary',
  'सह सचिव': 'Joint Secretary',
  'सचिव': 'Secretary',
  'प्रचार सचिव': 'Parchar Sachiv',
  'सह प्रचार सचिव': 'Seh Parchar Sachiv',
  'कोषाध्यक्ष': 'Treasurer',
  'कार्यकारिणी सदस्य': 'Executive Member',
  'सदस्य': 'Member',
  'प्रवक्ता': 'Spokesman',
  'मीडिया प्रभारी': 'Spokesman',
  'कार्यालय सचिव': 'Secretary',
  'प्रभारी': 'Convener / Prabhari',
  'संयोजक': 'Convener'
};

function normKey(s) {
  return String(s || '').trim().toLowerCase().replace(/\s+/g, ' ');
}

function normAlphaNum(s) {
  return String(s || '').toLowerCase().replace(/[^a-z0-9\u0900-\u097f]/g, '');
}

/**
 * Choose the best data sheet in an uploaded workbook.
 * Prefers explicitly requested sheetName, then 'CLEAN MAIN DATA', then 'MAIN DATA',
 * then the first non-chart sheet with data.
 */
function pickDataSheet(wb, requestedSheet = '') {
  const names = wb.SheetNames || [];
  if (requestedSheet && names.includes(requestedSheet)) return requestedSheet;

  const preferred = ['CLEAN MAIN DATA', 'MAIN DATA', 'PeopleTemplate', 'Workers', 'OfficeBearers'];
  for (const p of preferred) {
    const found = names.find(n => n.trim().toLowerCase() === p.toLowerCase());
    if (found) return found;
  }
  const nonChart = names.find(n => !n.startsWith('_') && !/chart/i.test(n));
  return nonChart || names[0];
}

/**
 * Detect column indices from row 0 headers (supports Hindi INLD MAIN DATA format AND English template format).
 */
function detectColumnMap(headerRow) {
  const headers = headerRow.map(h => String(h || '').trim());
  const byNorm = {};
  headers.forEach((h, idx) => {
    const k = normAlphaNum(h);
    if (k && byNorm[k] === undefined) byNorm[k] = idx;
  });

  const find = (...candidates) => {
    for (const c of candidates) {
      const k = normAlphaNum(c);
      if (byNorm[k] !== undefined) return byNorm[k];
    }
    return -1;
  };

  const cols = {
    sno: find('क्र', 'srno', 'sno', 'serialno'),
    zone: find('ज़ोन', 'जोन', 'zone', 'partyzone'),
    district: find('जिला', 'district', 'zila'),
    constituency: find('विधानसभा / हल्का', 'विधानसभाहल्का', 'विधानसभा', 'हल्का', 'constituency', 'halka', 'vidhansabha', 'assembly'),
    urbanRural: find('शहरी/ग्रामीण', 'शहरीग्रामीण', 'urbanrural', 'areatype'),
    level: find('इकाई', 'levelofpost', 'level', 'postlevel', 'unit'),
    cell: find('सेल', 'cell', 'partycell'),
    postEn: find('पद (English)', 'पदenglish', 'post', 'designation', 'posten'),
    postHi: find('पद (हिंदी)', 'पदहिंदी', 'posthindi', 'padhindi', 'posthi'),
    name: find('नाम', 'name', 'fullname', 'karyakartaname', 'workername'),
    father: find('पिता/पति', 'पितापति', 'fathersname', 'fathername', 'husbandname', 'father'),
    mobile: find('फोन', 'मोबाइल', 'mobile', 'mobileno', 'mobilenumber', 'phone', 'phoneno', 'contact'),
    whatsapp: find('whatsapp', 'whatsappno', 'whatsappnumber'),
    gender: find('लिंग', 'gender', 'sex'),
    dob: find('जन्मतिथि', 'dob', 'dateofbirth'),
    category: find('वर्ग', 'category'),
    caste: find('जाति', 'caste'),
    occupation: find('व्यवसाय', 'occupation', 'profession'),
    address: find('पता', 'address'),
    village: find('गाँव', 'गांव', 'village'),
    booth: find('बूथ', 'booth', 'boothno', 'boothnumber'),
    email: find('email', 'emailid'),
    city: find('शहर', 'city'),
    pincode: find('पिनकोड', 'pincode', 'pin')
  };

  // Fallback for "MAIN DATA" sheet where column 2 header is blank (" ") between ज़ोन (1) and विधानसभा / हल्का (3)
  if (cols.district === -1 && cols.zone === 1 && cols.constituency === 3 && headers[2] === '') {
    cols.district = 2;
  }

  return { cols, headers };
}

/**
 * Parse a workbook buffer into normalized people records ready for preview and DB commit.
 */
function parsePeopleExcelBuffer(buffer, lookups, options = {}) {
  const wb = XLSX.read(buffer, { type: 'buffer' });
  const sheets = wb.SheetNames || [];
  const selectedSheet = pickDataSheet(wb, options.sheetName || '');
  const ws = wb.Sheets[selectedSheet];
  if (!ws) throw new Error('Selected sheet not found in workbook');

  const aoa = XLSX.utils.sheet_to_json(ws, { header: 1, defval: '' });
  if (aoa.length < 2) throw new Error(`No data rows found in sheet "${selectedSheet}"`);

  const { cols, headers } = detectColumnMap(aoa[0]);
  if (cols.name === -1) {
    throw new Error(`Could not find a "नाम" or "Name" column in sheet "${selectedSheet}". Found headers: ${headers.filter(Boolean).join(', ')}`);
  }

  // Build fast lookup maps
  const distByName = new Map();
  for (const d of lookups.districts) {
    distByName.set(normKey(d.name), d);
  }
  const constByAc = new Map();
  const constByName = new Map();
  for (const c of lookups.constituencies) {
    if (c.ac_no) constByAc.set(Number(c.ac_no), c);
    constByName.set(normKey(c.name), c);
    // Also index without "(SC)" suffix
    const stripped = normKey(c.name.replace(/\(sc\)/gi, ''));
    if (stripped && !constByName.has(stripped)) constByName.set(stripped, c);
  }

  const zoneByConstName = new Map();
  for (const z of lookups.zones) {
    zoneByConstName.set(`${z.constituency_id}|${normKey(z.name)}`, z);
  }
  const vilByConstName = new Map();
  for (const v of lookups.villages) {
    vilByConstName.set(`${v.constituency_id}|${normKey(v.name)}`, v);
  }
  const boothByConstNo = new Map();
  for (const b of lookups.booths) {
    boothByConstNo.set(`${b.constituency_id}|${b.booth_no}`, b);
  }

  const postByLevelName = new Map();
  const postByNameOnly = new Map();
  for (const p of lookups.posts) {
    postByLevelName.set(`${normKey(p.level)}|${normKey(p.name)}`, p);
    if (!postByNameOnly.has(normKey(p.name))) postByNameOnly.set(normKey(p.name), p);
  }

  const cellByName = new Map();
  for (const cl of lookups.cells) {
    cellByName.set(normKey(cl.name), cl);
  }

  const catByName = new Map();
  for (const ct of lookups.categories) {
    catByName.set(normKey(ct.name), ct);
  }

  const casteByCatName = new Map();
  const casteByNameOnly = new Map();
  for (const cs of lookups.castes) {
    casteByCatName.set(`${cs.category_id}|${normKey(cs.name)}`, cs);
    if (!casteByNameOnly.has(normKey(cs.name))) casteByNameOnly.set(normKey(cs.name), cs);
  }

  const existingMobileMap = lookups.existingMobileMap || new Map(); // mobile -> existing person id
  const fileMobiles = new Set();

  const readyRows = [];
  const duplicateDbRows = [];
  const duplicateFileRows = [];
  const errorRows = [];
  const newCellsToCreate = new Set();

  const districtStats = new Map();
  const cellStats = new Map();
  let officeBearersCount = 0;
  let workersCount = 0;
  let missingMobileCount = 0;
  let invalidMobileCount = 0;

  const val = (row, idx) => (idx >= 0 && row[idx] !== undefined && row[idx] !== null ? String(row[idx]).trim() : '');

  for (let i = 1; i < aoa.length; i++) {
    const r = aoa[i];
    if (!r || !r.some(c => String(c || '').trim() !== '')) continue;
    const rowNum = i + 1;

    const name = val(r, cols.name);
    if (!name) {
      errorRows.push({ rowNum, name: '', mobile: val(r, cols.mobile), reason: 'Name is missing' });
      continue;
    }

    const father_name = val(r, cols.father);
    const rawPhone = val(r, cols.mobile);
    const rawWa = val(r, cols.whatsapp);
    const phoneMatch = rawPhone.match(/[6-9]\d{9}/);
    const waMatch = rawWa.match(/[6-9]\d{9}/);
    let mobile = phoneMatch ? phoneMatch[0] : '';
    const whatsapp = waMatch ? waMatch[0] : mobile;

    let phoneRemark = '';
    if (!rawPhone) {
      missingMobileCount++;
    } else if (!mobile) {
      invalidMobileCount++;
      phoneRemark = `Raw phone in Excel: ${rawPhone}`;
    }

    // Constituency lookup (supports "43-Dabwali", "06-Mullana (SC)", or plain name)
    const rawConst = val(r, cols.constituency);
    let cObj = null;
    if (rawConst) {
      const acMatch = rawConst.match(/^0*(\d{1,2})\s*[-–:.]/);
      if (acMatch) {
        cObj = constByAc.get(Number(acMatch[1])) || null;
      }
      if (!cObj) {
        const cleanedConst = rawConst.replace(/^0*\d{1,2}\s*[-–:.]\s*/, '').trim();
        cObj = constByName.get(normKey(cleanedConst))
          || constByName.get(normKey(cleanedConst.replace(/\(sc\)/gi, '')))
          || null;
      }
    }

    // District lookup (with alias handling + fallback from matched constituency)
    const rawDist = val(r, cols.district);
    let dObj = null;
    const distLow = normKey(rawDist);
    if (rawDist && !IGNORED_DISTRICTS.has(distLow)) {
      const aliased = DISTRICT_ALIASES[distLow] || distLow;
      dObj = distByName.get(aliased) || null;
    }
    if (!dObj && cObj) {
      dObj = lookups.districts.find(d => d.id === cObj.district_id) || null;
    }

    // Zone (differentiate Division/Political Zone like "Hisar Zone" vs Constituency Zone)
    const rawZone = val(r, cols.zone);
    let party_zone = '';
    let zObj = null;
    if (rawZone) {
      if (cObj) {
        zObj = zoneByConstName.get(`${cObj.id}|${normKey(rawZone)}`) || null;
      }
      if (!zObj) {
        party_zone = rawZone;
      }
    }

    // Village & Booth (optional, for standard format)
    const rawVil = val(r, cols.village);
    const vObj = (cObj && rawVil) ? (vilByConstName.get(`${cObj.id}|${normKey(rawVil)}`) || null) : null;
    const boothNo = cols.booth >= 0 ? (parseInt(val(r, cols.booth), 10) || null) : null;
    const bObj = (cObj && boothNo) ? (boothByConstNo.get(`${cObj.id}|${boothNo}`) || null) : null;

    // Unit / Post Level
    const rawLevel = val(r, cols.level);
    const normLvl = LEVEL_ALIASES[normKey(rawLevel)] !== undefined
      ? LEVEL_ALIASES[normKey(rawLevel)]
      : rawLevel;

    // Post (English + Hindi) -> Office Bearer vs Worker
    const rawPostEn = val(r, cols.postEn);
    const rawPostHi = val(r, cols.postHi);
    let post_id = null;
    let post_name = '';
    let post_level = normLvl;
    let post_rank = 999;

    if (rawPostEn || rawPostHi) {
      // Strip leading level prefix like "State ", "Dist ", "Assembly " when matching master_posts
      let candidateName = rawPostEn;
      if (!candidateName && rawPostHi) {
        candidateName = HINDI_POST_MAP[rawPostHi] || rawPostHi;
      }
      const strippedPost = candidateName
        .replace(/^(state|dist\.?|district|assembly\s+zone|assembly|national|halka)\s+/i, '')
        .trim();

      let pObj = null;
      if (post_level) {
        pObj = postByLevelName.get(`${normKey(post_level)}|${normKey(strippedPost)}`)
          || postByLevelName.get(`${normKey(post_level)}|${normKey(candidateName)}`)
          || null;
      }
      if (!pObj) {
        pObj = postByNameOnly.get(normKey(strippedPost))
          || postByNameOnly.get(normKey(candidateName))
          || null;
      }

      if (pObj) {
        post_id = pObj.id;
        post_level = post_level || pObj.level;
        post_name = rawPostEn || pObj.name;
        post_rank = pObj.rank;
      } else {
        post_name = rawPostEn || rawPostHi;
        post_rank = 500;
      }
    }

    const person_type = (rawPostEn || rawPostHi) ? 'office_bearer' : 'worker';

    // Cell lookup (with aliases & auto-creation list for new cells like General Cell, Social Media Cell, Purvanchal Cell)
    const rawCell = val(r, cols.cell);
    let cell_id = null;
    let cell_name = '';
    if (rawCell) {
      const canonicalCell = CELL_ALIASES[normKey(rawCell)] || rawCell;
      const clObj = cellByName.get(normKey(canonicalCell));
      if (clObj) {
        cell_id = clObj.id;
        cell_name = clObj.name;
      } else {
        cell_name = canonicalCell;
        newCellsToCreate.add(canonicalCell);
      }
    }

    // Category & Caste
    const rawCat = val(r, cols.category);
    const rawCaste = val(r, cols.caste);
    const catObj = rawCat ? (catByName.get(normKey(rawCat)) || null) : null;
    let csObj = null;
    if (rawCaste) {
      csObj = catObj
        ? (casteByCatName.get(`${catObj.id}|${normKey(rawCaste)}`) || casteByNameOnly.get(normKey(rawCaste)) || null)
        : (casteByNameOnly.get(normKey(rawCaste)) || null);
    }

    const urban_rural = val(r, cols.urbanRural);
    const occupation = val(r, cols.occupation);
    const address = val(r, cols.address);
    const genderRaw = val(r, cols.gender);
    const gender = genderRaw
      ? (/^f/i.test(genderRaw) ? 'Female' : /^o/i.test(genderRaw) ? 'Other' : 'Male')
      : (cell_name === 'Women Cell' ? 'Female' : 'Male');

    const dobRaw = val(r, cols.dob);
    const dob = /^\d{4}-\d{2}-\d{2}/.test(dobRaw) ? dobRaw.slice(0, 10) : null;

    const record = {
      rowNum,
      person_type,
      district_id: dObj ? dObj.id : null,
      district_name: dObj ? dObj.name : (IGNORED_DISTRICTS.has(distLow) ? '' : rawDist),
      constituency_id: cObj ? cObj.id : null,
      constituency_name: cObj ? cObj.name : rawConst,
      zone_id: zObj ? zObj.id : (bObj?.zone_id || vObj?.zone_id || null),
      village_id: vObj ? vObj.id : (bObj?.village_id || null),
      booth_id: bObj ? bObj.id : null,
      party_zone,
      urban_rural,
      name,
      father_name,
      dob,
      mobile: mobile || null,
      whatsapp: whatsapp || '',
      gender,
      post_level,
      post_id,
      post_name,
      post_name_hi: rawPostHi,
      post_rank,
      cell_id,
      cell_name,
      category_id: catObj ? catObj.id : null,
      category_name: catObj ? catObj.name : rawCat,
      caste_id: csObj ? csObj.id : null,
      caste_name: csObj ? csObj.name : rawCaste,
      occupation,
      email: val(r, cols.email),
      address,
      city: val(r, cols.city),
      pincode: val(r, cols.pincode),
      remarks: phoneRemark
    };

    // Duplicate mobile check (in-file first, then in-DB)
    if (mobile) {
      if (fileMobiles.has(mobile)) {
        duplicateFileRows.push({ ...record, reason: 'Duplicate mobile inside same Excel file' });
        continue;
      }
      fileMobiles.add(mobile);

      if (existingMobileMap.has(mobile)) {
        duplicateDbRows.push({
          ...record,
          existingId: existingMobileMap.get(mobile),
          reason: 'Mobile already exists in database'
        });
        continue;
      }
    }

    if (person_type === 'office_bearer') officeBearersCount++;
    else workersCount++;

    const dLabel = record.district_name || 'State / Unassigned';
    districtStats.set(dLabel, (districtStats.get(dLabel) || 0) + 1);
    if (cell_name) cellStats.set(cell_name, (cellStats.get(cell_name) || 0) + 1);

    readyRows.push(record);
  }

  return {
    sheets,
    selectedSheet,
    totalRows: readyRows.length + duplicateDbRows.length + duplicateFileRows.length + errorRows.length,
    readyCount: readyRows.length,
    officeBearersCount,
    workersCount,
    duplicateDbCount: duplicateDbRows.length,
    duplicateFileCount: duplicateFileRows.length,
    missingMobileCount,
    invalidMobileCount,
    errorCount: errorRows.length,
    newCellsToCreate: [...newCellsToCreate],
    districtBreakdown: [...districtStats.entries()].sort((a, b) => b[1] - a[1]).slice(0, 15).map(([name, count]) => ({ name, count })),
    cellBreakdown: [...cellStats.entries()].sort((a, b) => b[1] - a[1]).map(([name, count]) => ({ name, count })),
    readyRows,
    duplicateDbRows,
    duplicateFileRows,
    errorRows
  };
}

module.exports = {
  parsePeopleExcelBuffer,
  pickDataSheet,
  detectColumnMap
};
