// Complete Haryana 22 Districts & 90 Vidhan Sabha Constituencies (Official AC Numbers 1-90)
// Plus INLD Organizational Master Data (Levels, Posts, Cells, Categories & Castes) from BRD & INLD PDF

const HARYANA_CONSTITUENCIES = [
  // Panchkula (2)
  { acNo: 1, name: 'Kalka', district: 'Panchkula' },
  { acNo: 2, name: 'Panchkula', district: 'Panchkula' },
  // Ambala (4)
  { acNo: 3, name: 'Naraingarh', district: 'Ambala' },
  { acNo: 4, name: 'Ambala Cantt.', district: 'Ambala' },
  { acNo: 5, name: 'Ambala City', district: 'Ambala' },
  { acNo: 6, name: 'Mulana (SC)', district: 'Ambala' },
  // Yamunanagar (4)
  { acNo: 7, name: 'Sadhaura (SC)', district: 'Yamunanagar' },
  { acNo: 8, name: 'Jagadhri', district: 'Yamunanagar' },
  { acNo: 9, name: 'Yamunanagar', district: 'Yamunanagar' },
  { acNo: 10, name: 'Radaur', district: 'Yamunanagar' },
  // Kurukshetra (4)
  { acNo: 11, name: 'Ladwa', district: 'Kurukshetra' },
  { acNo: 12, name: 'Shahbad (SC)', district: 'Kurukshetra' },
  { acNo: 13, name: 'Thanesar', district: 'Kurukshetra' },
  { acNo: 14, name: 'Pehowa', district: 'Kurukshetra' },
  // Kaithal (4)
  { acNo: 15, name: 'Guhla (SC)', district: 'Kaithal' },
  { acNo: 16, name: 'Kalayat', district: 'Kaithal' },
  { acNo: 17, name: 'Kaithal', district: 'Kaithal' },
  { acNo: 18, name: 'Pundri', district: 'Kaithal' },
  // Karnal (5)
  { acNo: 19, name: 'Nilokheri (SC)', district: 'Karnal' },
  { acNo: 20, name: 'Indri', district: 'Karnal' },
  { acNo: 21, name: 'Karnal', district: 'Karnal' },
  { acNo: 22, name: 'Gharaunda', district: 'Karnal' },
  { acNo: 23, name: 'Assandh', district: 'Karnal' },
  // Panipat (4)
  { acNo: 24, name: 'Panipat Rural', district: 'Panipat' },
  { acNo: 25, name: 'Panipat City', district: 'Panipat' },
  { acNo: 26, name: 'Israna (SC)', district: 'Panipat' },
  { acNo: 27, name: 'Samalkha', district: 'Panipat' },
  // Sonipat (6)
  { acNo: 28, name: 'Ganaur', district: 'Sonipat' },
  { acNo: 29, name: 'Rai', district: 'Sonipat' },
  { acNo: 30, name: 'Kharkhauda (SC)', district: 'Sonipat' },
  { acNo: 31, name: 'Sonipat', district: 'Sonipat' },
  { acNo: 32, name: 'Gohana', district: 'Sonipat' },
  { acNo: 33, name: 'Baroda', district: 'Sonipat' },
  // Jind (5)
  { acNo: 34, name: 'Julana', district: 'Jind' },
  { acNo: 35, name: 'Safidon', district: 'Jind' },
  { acNo: 36, name: 'Jind', district: 'Jind' },
  { acNo: 37, name: 'Uchana Kalan', district: 'Jind' },
  { acNo: 38, name: 'Narwana (SC)', district: 'Jind' },
  // Fatehabad (3)
  { acNo: 39, name: 'Tohana', district: 'Fatehabad' },
  { acNo: 40, name: 'Fatehabad', district: 'Fatehabad' },
  { acNo: 41, name: 'Ratia (SC)', district: 'Fatehabad' },
  // Sirsa (5)
  { acNo: 42, name: 'Kalanwali (SC)', district: 'Sirsa' },
  { acNo: 43, name: 'Dabwali', district: 'Sirsa' },
  { acNo: 44, name: 'Rania', district: 'Sirsa' },
  { acNo: 45, name: 'Sirsa', district: 'Sirsa' },
  { acNo: 46, name: 'Ellenabad', district: 'Sirsa' },
  // Hisar (7)
  { acNo: 47, name: 'Adampur', district: 'Hisar' },
  { acNo: 48, name: 'Uklana (SC)', district: 'Hisar' },
  { acNo: 49, name: 'Narnaund', district: 'Hisar' },
  { acNo: 50, name: 'Hansi', district: 'Hisar' },
  { acNo: 51, name: 'Barwala', district: 'Hisar' },
  { acNo: 52, name: 'Hisar', district: 'Hisar' },
  { acNo: 53, name: 'Nalwa', district: 'Hisar' },
  // Bhiwani (4)
  { acNo: 54, name: 'Loharu', district: 'Bhiwani' },
  // Charkhi Dadri (2)
  { acNo: 55, name: 'Badhra', district: 'Charkhi Dadri' },
  { acNo: 56, name: 'Dadri', district: 'Charkhi Dadri' },
  // Bhiwani cont.
  { acNo: 57, name: 'Bhiwani', district: 'Bhiwani' },
  { acNo: 58, name: 'Tosham', district: 'Bhiwani' },
  { acNo: 59, name: 'Bawani Khera (SC)', district: 'Bhiwani' },
  // Rohtak (4)
  { acNo: 60, name: 'Meham', district: 'Rohtak' },
  { acNo: 61, name: 'Garhi Sampla-Kiloi', district: 'Rohtak' },
  { acNo: 62, name: 'Rohtak', district: 'Rohtak' },
  { acNo: 63, name: 'Kalanaur (SC)', district: 'Rohtak' },
  // Jhajjar (4)
  { acNo: 64, name: 'Bahadurgarh', district: 'Jhajjar' },
  { acNo: 65, name: 'Badli', district: 'Jhajjar' },
  { acNo: 66, name: 'Jhajjar (SC)', district: 'Jhajjar' },
  { acNo: 67, name: 'Beri', district: 'Jhajjar' },
  // Mahendragarh (4)
  { acNo: 68, name: 'Ateli', district: 'Mahendragarh' },
  { acNo: 69, name: 'Mahendragarh', district: 'Mahendragarh' },
  { acNo: 70, name: 'Narnaul', district: 'Mahendragarh' },
  { acNo: 71, name: 'Nangal Chaudhry', district: 'Mahendragarh' },
  // Rewari (3)
  { acNo: 72, name: 'Bawal (SC)', district: 'Rewari' },
  { acNo: 73, name: 'Kosli', district: 'Rewari' },
  { acNo: 74, name: 'Rewari', district: 'Rewari' },
  // Gurugram (4)
  { acNo: 75, name: 'Pataudi (SC)', district: 'Gurugram' },
  { acNo: 76, name: 'Badshahpur', district: 'Gurugram' },
  { acNo: 77, name: 'Gurgaon', district: 'Gurugram' },
  { acNo: 78, name: 'Sohna', district: 'Gurugram' },
  // Nuh (3)
  { acNo: 79, name: 'Nuh', district: 'Nuh' },
  { acNo: 80, name: 'Ferozepur Jhirka', district: 'Nuh' },
  { acNo: 81, name: 'Punahana', district: 'Nuh' },
  // Palwal (3)
  { acNo: 82, name: 'Hathin', district: 'Palwal' },
  { acNo: 83, name: 'Hodal (SC)', district: 'Palwal' },
  { acNo: 84, name: 'Palwal', district: 'Palwal' },
  // Faridabad (6)
  { acNo: 85, name: 'Prithla', district: 'Faridabad' },
  { acNo: 86, name: 'Faridabad NIT', district: 'Faridabad' },
  { acNo: 87, name: 'Badkhal', district: 'Faridabad' },
  { acNo: 88, name: 'Ballabgarh', district: 'Faridabad' },
  { acNo: 89, name: 'Faridabad', district: 'Faridabad' },
  { acNo: 90, name: 'Tigaon', district: 'Faridabad' }
];

const MASTER_POSTS = {
  National: [
    'President', 'Senior Vice President', 'Vice President', 'Secretary General'
  ],
  State: [
    'President', 'Senior Vice President', 'Vice President', 'Secretary General',
    'General Secretary', 'Secretary', 'Joint Secretary', 'Organizing Secretary',
    'Spokesman', 'Parchar Sachiv', 'Seh Parchar Sachiv', 'Treasurer',
    'Executive Member', 'Special Invitee Member', 'Member', 'PAC Member',
    'Parliamentary Board', 'Discipline Action Committee', 'Policy & Programme Committee',
    'Convener / Prabhari', 'Sah Prabhari'
  ],
  'Lok Sabha / Rajya Sabha': ['Member (MP)', 'Ex-MP'],
  'Vidhan Sabha': ['Member (MLA)', 'Ex-MLA'],
  District: [
    'President', 'Senior Vice President', 'Vice President', 'General Secretary',
    'Secretary', 'Joint Secretary', 'Organizing Secretary', 'Spokesman',
    'Parchar Sachiv', 'Seh Parchar Sachiv', 'Convener', 'Sah Prabhari'
  ],
  Halka: [
    'President', 'Senior Vice President', 'Vice President', 'Joint Secretary',
    'Organizing Secretary', 'Spokesman'
  ],
  Zone: ['President', 'Vice President', 'Secretary', 'Zone Prabhari'],
  Booth: ['Incharge', 'Member'],
  Cell: ['President', 'Vice President', 'Secretary'],
  City: ['President', 'Senior Vice President', 'Vice President', 'Secretary', 'Joint Secretary', 'Organizing Secretary', 'Spokesman', 'Parchar Sachiv', 'Seh Parchar Sachiv'],
  MC: ['President', 'Member'],
  'Zila Parishad': ['President', 'Member'],
  'Block Samiti': ['President', 'Member'],
  Office: ['Secretary']
};

const MASTER_CELLS = [
  'Women Cell', 'Youth Cell', 'SC Cell', 'BC Cell', 'Legal Cell', 'Sports Cell',
  'Ex-Servicemen Cell', 'Intellectual Cell', 'Kisan Cell', 'Labour Cell',
  'Traders Cell', 'Karamchari Cell', 'Medical Cell', 'Minority Cell',
  'Vimukat & Tapriwas Cell', 'Press Parvakta', 'Student Cell (ISO)'
];

const MASTER_CATEGORIES = {
  General: ['Jat', 'Brahmin', 'Bania / Aggarwal', 'Rajput', 'Punjabi / Arora / Khatri', 'Bishnoi', 'Ror', 'Tyagi', 'Sikh (General)', 'Other General'],
  SC: ['Chamar / Jatav / Ramdasia', 'Balmiki / Mazhabi', 'Dhanak', 'Bazigar', 'Khatik', 'Oad', 'Sansi', 'Other SC'],
  DSC: ['Balmiki', 'Dhanak', 'Bazigar', 'Sansi', 'Dehiya', 'Other DSC'],
  BC: ['Ahir / Yadav', 'Saini', 'Kumhar / Prajapati', 'Kamboj', 'Gurjar', 'Lohar / Tarkhan', 'Sunar', 'Nai', 'Jogi', 'Jhinwar / Kashyap', 'Darzi', 'Meo', 'Other BC'],
  OBC: ['Yadav', 'Saini', 'Gurjar', 'Kumhar', 'Kamboj', 'Kashyap', 'Other OBC']
};

// Default RBAC permission matrix from BRD Section 5.3
const DEFAULT_ROLE_PERMISSIONS = {
  admin: {
    label: 'Admin',
    scope: 'state',
    area_view: true, area_manage: true,
    zones_manage: true,
    master_settings: true,
    users_manage: true,
    rbac_manage: true,
    people_view: true, people_add: true, people_edit: true, people_delete: true, people_move: true,
    import_manage: true,
    export_data: true,
    idcards_generate: true,
    voters_view: true, voters_upload: true, voters_edit: true,
    green_mark: true, green_unmark: true,
    target_sheet_view: true,
    campaign_create: true, campaign_view: true, campaign_done: true,
    audit_view: true,
    maps_view: true, maps_manage: true
  },
  district_admin: {
    label: 'District Admin',
    scope: 'district',
    area_view: true, area_manage: false,
    zones_manage: false,
    master_settings: false,
    users_manage: false,
    rbac_manage: false,
    people_view: true, people_add: true, people_edit: true, people_delete: false, people_move: true,
    import_manage: false,
    export_data: true,
    idcards_generate: true,
    voters_view: true, voters_upload: false, voters_edit: false,
    green_mark: false, green_unmark: false,
    target_sheet_view: true,
    campaign_create: true, campaign_view: true, campaign_done: false,
    audit_view: false,
    maps_view: true, maps_manage: false
  },
  constituency_admin: {
    label: 'Constituency Admin',
    scope: 'constituency',
    area_view: true, area_manage: false,
    zones_manage: false,
    master_settings: false,
    users_manage: false,
    rbac_manage: false,
    people_view: true, people_add: true, people_edit: false, people_delete: false, people_move: false,
    import_manage: false,
    export_data: true,
    idcards_generate: true,
    voters_view: true, voters_upload: false, voters_edit: false,
    green_mark: true, green_unmark: false,
    target_sheet_view: true,
    campaign_create: true, campaign_view: true, campaign_done: false,
    audit_view: false,
    maps_view: true, maps_manage: false
  },
  zone_admin: {
    label: 'Zone Admin',
    scope: 'zone',
    area_view: true, area_manage: false,
    zones_manage: false,
    master_settings: false,
    users_manage: false,
    rbac_manage: false,
    people_view: true, people_add: false, people_edit: false, people_delete: false, people_move: false,
    import_manage: false,
    export_data: false,
    idcards_generate: false,
    voters_view: true, voters_upload: false, voters_edit: false,
    green_mark: false, green_unmark: false,
    target_sheet_view: true,
    campaign_create: false, campaign_view: true, campaign_done: false,
    audit_view: false,
    maps_view: true, maps_manage: false
  },
  booth_admin: {
    label: 'Booth Admin',
    scope: 'booth',
    area_view: true, area_manage: false,
    zones_manage: false,
    master_settings: false,
    users_manage: false,
    rbac_manage: false,
    people_view: true, people_add: false, people_edit: false, people_delete: false, people_move: false,
    import_manage: false,
    export_data: true,
    idcards_generate: false,
    voters_view: true, voters_upload: false, voters_edit: false,
    green_mark: true, green_unmark: true,
    target_sheet_view: true,
    campaign_create: false, campaign_view: true, campaign_done: true,
    audit_view: false,
    maps_view: true, maps_manage: false
  },
  cell_admin: {
    label: 'Cell Admin',
    scope: 'cell',
    area_view: true, area_manage: false,
    zones_manage: false,
    master_settings: false,
    users_manage: false,
    rbac_manage: false,
    people_view: true, people_add: true, people_edit: false, people_delete: false, people_move: false,
    import_manage: false,
    export_data: true,
    idcards_generate: false,
    voters_view: false, voters_upload: false, voters_edit: false,
    green_mark: false, green_unmark: false,
    target_sheet_view: false,
    campaign_create: false, campaign_view: false, campaign_done: false,
    audit_view: false,
    maps_view: false, maps_manage: false
  }
};

module.exports = {
  HARYANA_CONSTITUENCIES,
  MASTER_POSTS,
  MASTER_CELLS,
  MASTER_CATEGORIES,
  DEFAULT_ROLE_PERMISSIONS
};
