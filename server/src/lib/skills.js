/**
 * The one list of tech stacks / skills the whole app agrees on, and the functions that turn whatever someone typed
 * ("python", "PYTHON", "Dot net", "ROR", "Data Enginner (Remote)", "AI/ML") into one of its names.
 *
 * Used by: the vendor Tech stack field (saved in this format), the "Standardise tech stacks" clean-up of the vendors that already exist,
 * the skill dropdown (served by GET /match-suggestions/skills), and the requirement <-> profile / vendor matching.
 *
 * Each entry: [label, category, aliases, implies]
 *   label    - the name everybody sees
 *   aliases  - other ways people write it (matched ignoring case, spaces, dots and dashes)
 *   implies  - skills a person with this one is taken to have too ("MERN" has React, Node.js ...). One way only: Spring implies Java, Java does not imply Spring.
 */
const ENTRIES = [
  // languages
  ['JavaScript', 'language', ['js', 'java script', 'ecmascript', 'es6', 'vanilla js'], []],
  ['TypeScript', 'language', ['ts', 'type script'], ['JavaScript']],
  ['Python', 'language', ['py', 'python3', 'python 3', 'core python'], []],
  ['Java', 'language', ['core java', 'java8', 'java 8', 'java 11', 'java 17', 'j2ee', 'jee', 'java developer'], []],
  ['C#', 'language', ['csharp', 'c sharp'], []],
  ['C++', 'language', ['cpp', 'cplusplus', 'c plus plus'], []],
  ['C', 'language', ['c language', 'c programming'], []],
  ['Go', 'language', ['golang', 'go lang'], []],
  ['Rust', 'language', ['rust lang'], []],
  ['Ruby', 'language', ['ruby lang'], []],
  ['PHP', 'language', ['php developer', 'core php'], []],
  ['Kotlin', 'language', [], []],
  ['Swift', 'language', [], []],
  ['Scala', 'language', [], []],
  ['Perl', 'language', [], []],
  ['Dart', 'language', [], []],
  ['R', 'language', ['r language', 'r programming'], []],
  ['SQL', 'language', ['pl/sql', 'plsql', 'tsql', 't-sql', 'sql developer'], []],
  ['Bash / Shell', 'language', ['bash', 'shell', 'shell scripting', 'bash/shell', 'unix shell'], []],
  ['PowerShell', 'language', ['power shell'], []],

  // frontend
  ['React', 'frontend', ['reactjs', 'react.js', 'react js', 'react-js', 'react developer'], ['JavaScript']],
  ['Next.js', 'frontend', ['next', 'nextjs', 'next js'], ['React', 'JavaScript']],
  ['Vue.js', 'frontend', ['vue', 'vuejs', 'vue js'], ['JavaScript']],
  ['Nuxt.js', 'frontend', ['nuxt', 'nuxtjs'], ['Vue.js', 'JavaScript']],
  ['Angular', 'frontend', ['angularjs', 'angular js', 'angular 2+', 'angular2', 'angular developer'], ['TypeScript', 'JavaScript']],
  ['Svelte', 'frontend', ['sveltekit'], ['JavaScript']],
  ['Redux', 'frontend', ['redux toolkit'], ['JavaScript']],
  ['HTML', 'frontend', ['html5'], []],
  ['CSS', 'frontend', ['css3'], []],
  ['Sass / SCSS', 'frontend', ['sass', 'scss'], ['CSS']],
  ['Tailwind CSS', 'frontend', ['tailwind'], ['CSS']],
  ['Bootstrap', 'frontend', [], ['CSS']],
  ['jQuery', 'frontend', ['j query'], ['JavaScript']],
  ['Webpack', 'frontend', [], []],
  ['Vite', 'frontend', [], []],
  ['Frontend', 'frontend', ['front end', 'front-end', 'fronted', 'frontend developer', 'front end developer', 'ui development', 'web ui'], []],

  // backend
  ['Node.js', 'backend', ['node', 'nodejs', 'node js', 'node.js developer'], ['JavaScript']],
  ['Express', 'backend', ['expressjs', 'express.js', 'express js'], ['Node.js', 'JavaScript']],
  ['NestJS', 'backend', ['nest', 'nestjs', 'nest.js'], ['Node.js', 'TypeScript']],
  ['Django', 'backend', ['django rest', 'drf'], ['Python']],
  ['Flask', 'backend', [], ['Python']],
  ['FastAPI', 'backend', ['fast api'], ['Python']],
  ['Spring / Spring Boot', 'backend', ['spring', 'springboot', 'spring boot', 'spring framework', 'spring mvc'], ['Java']],
  ['.NET / ASP.NET', 'backend', ['.net', 'dotnet', 'dot net', 'net', '.net core', 'dotnet core', 'dot net core', 'asp.net', 'asp net', 'aspnet', 'asp.net core', '.net/.net core', '.net framework', 'c# .net', 'c#.net', 'dotnet developer', 'vb.net', 'ms .net'], ['C#']],
  ['Laravel', 'backend', [], ['PHP']],
  ['Ruby on Rails', 'backend', ['ror', 'rails', 'ruby on rail', 'ruby rails'], ['Ruby']],
  ['GraphQL', 'backend', ['graph ql'], []],
  ['REST APIs', 'backend', ['rest', 'restful', 'rest api', 'restful api', 'restful apis', 'api development'], []],
  ['gRPC', 'backend', [], []],
  ['Microservices', 'backend', ['micro services', 'microservice'], []],
  ['Backend', 'backend', ['back end', 'back-end', 'backend developer', 'server side'], []],
  ['Full Stack', 'backend', ['fullstack', 'full-stack', 'full stack developer', 'full stack engineer', 'fullstack developer'], []],
  ['MERN Stack', 'backend', ['mern', 'mern stack'], ['MongoDB', 'Express', 'React', 'Node.js', 'JavaScript']],
  ['MEAN Stack', 'backend', ['mean', 'mean stack'], ['MongoDB', 'Express', 'Angular', 'Node.js', 'JavaScript']],

  // database
  ['PostgreSQL', 'database', ['postgres', 'postgre sql', 'psql', 'postgresql dba'], ['SQL']],
  ['MySQL', 'database', ['my sql', 'mariadb'], ['SQL']],
  ['MongoDB', 'database', ['mongo', 'mongo db'], []],
  ['Redis', 'database', [], []],
  ['SQLite', 'database', [], ['SQL']],
  ['Oracle DB', 'database', ['oracle', 'oracle database', 'oracle dba'], ['SQL']],
  ['SQL Server', 'database', ['mssql', 'ms sql', 'microsoft sql server', 'sql server dba'], ['SQL']],
  ['Elasticsearch', 'database', ['elastic search', 'elk', 'elastic'], []],
  ['Cassandra', 'database', [], []],
  ['DynamoDB', 'database', ['dynamo db'], ['AWS']],
  ['Prisma ORM', 'database', ['prisma'], []],
  ['Snowflake', 'database', [], ['SQL']],

  // cloud / devops
  ['AWS', 'cloud_devops', ['amazon web services', 'amazon aws', 'aws cloud'], ['Cloud']],
  ['Azure', 'cloud_devops', ['microsoft azure', 'azure cloud'], ['Cloud']],
  ['Google Cloud (GCP)', 'cloud_devops', ['gcp', 'google cloud', 'google cloud platform'], ['Cloud']],
  ['Cloud', 'cloud_devops', ['cloud computing', 'cloud engineer', 'cloud architect'], []],
  ['DevOps', 'cloud_devops', ['dev ops', 'devops engineer', 'devsecops', 'sre', 'site reliability'], []],
  ['Docker', 'cloud_devops', ['containers', 'containerization'], []],
  ['Kubernetes', 'cloud_devops', ['k8s', 'kube', 'eks', 'aks', 'gke'], ['Docker']],
  ['Terraform', 'cloud_devops', ['iac', 'infrastructure as code'], []],
  ['Jenkins', 'cloud_devops', ['ci/cd', 'cicd', 'ci cd'], []],
  ['GitHub Actions', 'cloud_devops', ['github action', 'gh actions'], []],
  ['GitLab CI', 'cloud_devops', ['gitlab', 'gitlab ci/cd'], []],
  ['Ansible', 'cloud_devops', [], []],
  ['Nginx', 'cloud_devops', [], []],
  ['Linux', 'cloud_devops', ['linux admin', 'unix', 'linux administration'], []],

  // mobile
  ['Mobile', 'mobile', ['mobile development', 'mobile app', 'mobile apps', 'mobile developer', 'mobility', 'app development'], []],
  ['React Native', 'mobile', ['reactnative', 'react-native', 'rn'], ['React', 'JavaScript', 'Mobile']],
  ['Flutter', 'mobile', ['flutter developer'], ['Dart', 'Mobile']],
  ['Android (Native)', 'mobile', ['android', 'android native', 'android developer', 'android sdk'], ['Mobile', 'Java']],
  ['iOS (Native)', 'mobile', ['ios', 'iphone', 'ios developer', 'ios native'], ['Mobile', 'Swift']],
  ['Ionic', 'mobile', [], ['Mobile', 'JavaScript']],

  // testing / QA
  ['QA / Testing', 'testing_qa', ['qa', 'quality assurance', 'testing', 'software testing', 'tester', 'qa testing', 'qa engineer', 'qa tester', 'sdet', 'test engineer'], []],
  ['Test Automation', 'testing_qa', ['qa automation', 'automation testing', 'automation', 'qa/automation', 'test automation', 'automation qa', 'automation tester'], ['QA / Testing']],
  ['Manual Testing', 'testing_qa', ['manual qa', 'manual tester'], ['QA / Testing']],
  ['Performance Testing', 'testing_qa', ['load testing', 'jmeter', 'performance engineer'], ['QA / Testing']],
  ['Jest', 'testing_qa', [], ['JavaScript']],
  ['Cypress', 'testing_qa', [], ['Test Automation', 'JavaScript']],
  ['Selenium', 'testing_qa', [], ['Test Automation']],
  ['Playwright', 'testing_qa', [], ['Test Automation']],
  ['JUnit', 'testing_qa', [], ['Java']],

  // data / AI
  ['Data Engineering', 'data_ai', ['data engineer', 'data enginner', 'data engineers', 'data eng', 'big data', 'big data engineer', 'etl', 'etl developer', 'data pipeline', 'data pipelines'], []],
  ['Data Analytics', 'data_ai', ['data analyst', 'data analysis', 'analytics', 'data anaylst', 'data analytic', 'business analytics', 'bi', 'business intelligence', 'bi developer'], []],
  ['Data Science', 'data_ai', ['data scientist', 'datascience'], ['AI / ML']],
  ['AI / ML', 'data_ai', ['ai/ml', 'ai ml', 'aiml', 'ai', 'ml', 'ml/ai', 'ai & ml', 'ai and ml', 'artificial intelligence', 'machine learning', 'ml engineer', 'ai engineer', 'ai/ml engineer'], []],
  ['Deep Learning', 'data_ai', ['dl', 'neural networks', 'computer vision', 'cv', 'nlp', 'natural language processing'], ['AI / ML']],
  ['Generative AI', 'data_ai', ['genai', 'gen ai', 'generative ai', 'llm', 'llms', 'agentic ai', 'ai agents', 'langchain', 'rag', 'mcp', 'prompt engineering'], ['AI / ML']],
  ['PyTorch', 'data_ai', [], ['Python', 'AI / ML']],
  ['TensorFlow', 'data_ai', [], ['Python', 'AI / ML']],
  ['Pandas', 'data_ai', [], ['Python']],
  ['NumPy', 'data_ai', [], ['Python']],
  ['Apache Spark', 'data_ai', ['spark', 'pyspark', 'hadoop'], ['Data Engineering']],
  ['Databricks', 'data_ai', [], ['Data Engineering', 'Apache Spark']],
  ['Power BI', 'data_ai', ['powerbi', 'power-bi'], ['Data Analytics']],
  ['Tableau', 'data_ai', [], ['Data Analytics']],

  // platforms / other
  ['Salesforce', 'other', ['sales force', 'sfdc', 'salesforce crm', 'salesforce developer', 'salesforce admin', 'apex'], []],
  ['SAP', 'other', ['sap erp', 'sap abap', 'abap', 'sap hana', 'sap fico', 'sap mm', 's/4hana', 's4hana', 'sap s/4hana'], []],
  ['ServiceNow', 'other', ['service now', 'servicenow developer', 'snow'], []],
  ['Dynamics 365', 'other', ['d365', 'dynamics365', 'microsoft dynamics', 'microsoft dynamics365', 'microsoft dynamics 365', 'ms dynamics', 'dynamics crm', 'dynamics ax'], []],
  ['Workday', 'other', ['workday hcm', 'workday integration', 'workday developer'], []],
  ['Adobe AEM', 'other', ['aem', 'adobe', 'adobe experience manager', 'adobe aem', 'adobe experience cloud'], []],
  ['RPA', 'other', ['uipath', 'ui path', 'automation anywhere', 'blue prism', 'robotic process automation'], []],
  ['FHIR', 'other', ['fhir api', 'hl7 fhir'], []],
  ['HL7', 'other', ['hl7 v2'], []],
  ['Agile / Scrum', 'other', ['agile', 'scrum', 'scrum master', 'kanban'], []],
  ['Jira', 'other', [], []],
  ['Git', 'other', ['github', 'version control'], []],
  ['Blockchain', 'other', ['web3', 'solidity', 'smart contracts'], []],
  ['Cybersecurity', 'other', ['security', 'cyber security', 'infosec', 'information security', 'application security', 'appsec'], []],
  ['UI / UX Design', 'other', ['ui/ux', 'ui ux', 'uiux', 'ui', 'ux', 'designer', 'designers', 'ui designer', 'ux designer', 'ui/ux designer', 'figma', 'product design', 'graphic design'], []],
  ['Product Management', 'other', ['product manager', 'product owner'], []],
];

// Words that only describe seniority or the way of working: they are not a tech stack and are dropped silently.
const NOISE = new Set([
  'senior', 'junior', 'sr', 'jr', 'lead', 'expert', 'developer', 'developers', 'engineer', 'engineers', 'remote', 'onsite', 'oniste', 'on-site',
  'hybrid', 'only', 'wfh', 'all', 'any', 'others', 'other', 'etc', 'and', 'or', 'with', 'of', 'the', 'resources', 'profiles', 'immediate', 'urgent',
]);

/** "Node.js", "Node JS" and "nodejs" share one key; "C#", "C++" and ".NET" keep what makes them different. */
const keyOf = (value) => String(value || '').toLowerCase().replace(/[^a-z0-9+#]/g, '');

const byLabel = new Map();
const index = new Map(); // key -> entry
const entries = ENTRIES.map(([label, category, aliases, implies]) => {
  const entry = { label, category, aliases, implies };
  byLabel.set(label, entry);
  return entry;
});
function addKey(key, entry) {
  if (!key) return;
  // the first entry to claim a key keeps it, so a typo in the list can never silently re-point a skill
  if (!index.has(key)) index.set(key, entry);
}
for (const entry of entries) {
  addKey(keyOf(entry.label), entry);
  for (const alias of entry.aliases) addKey(keyOf(alias), entry);
}
// "Spring / Spring Boot" is also found by its two halves; ".NET / ASP.NET" likewise.
for (const entry of entries) {
  if (entry.label.includes(' / ')) for (const part of entry.label.split(' / ')) addKey(keyOf(part), entry);
}
const indexKeys = [...index.keys()];

function distance(a, b, limit) {
  if (Math.abs(a.length - b.length) > limit) return limit + 1;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i += 1) {
    const cur = [i];
    let rowMin = i;
    for (let j = 1; j <= b.length; j += 1) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (cur[j] < rowMin) rowMin = cur[j];
    }
    if (rowMin > limit) return limit + 1;
    prev = cur;
  }
  return prev[b.length];
}

/** A typo ("Enginner", "Fronted") of a known name: only when it is close to exactly one known key and long enough to be sure. */
function fuzzy(key) {
  if (key.length < 6) return null;
  const limit = key.length >= 10 ? 2 : 1;
  let best = null;
  let bestDistance = limit + 1;
  let tie = false;
  for (const known of indexKeys) {
    if (known.length < 6) continue;
    const d = distance(key, known, limit);
    if (d < bestDistance) { best = known; bestDistance = d; tie = false; } else if (d === bestDistance && d <= limit && index.get(known) !== index.get(best)) tie = true;
  }
  return best && !tie && bestDistance <= limit ? index.get(best) : null;
}

/** Takes the note out of "Salesforce (Oniste- Bangalore)", "ML / AI - only remote", "mern stack ( Remote)". */
function stripNotes(raw) {
  return String(raw || '')
    .replace(/\([^)]*\)/g, ' ')
    .replace(/\s[-–—]\s.*$/, (rest) => (/(remote|onsite|oniste|on-site|hybrid|location|only|bangalore|hyderabad|pune|noida|gurgaon|gurugram|ncr|mumbai|delhi|chennai|ahmedabad|gandhinagar|indore)/i.test(rest) ? '' : rest))
    .replace(/\b(remote|onsite|oniste|on-site|hybrid)\b/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** "python" -> "Python", "machine learning" -> "Machine Learning": a name we do not know is tidied, never invented. */
function tidy(part) {
  const text = part.replace(/\s+/g, ' ').trim();
  if (!text) return '';
  if (text !== text.toLowerCase() && text !== text.toUpperCase()) return text; // someone typed it with care (iOS, GraphQL): keep
  if (text === text.toUpperCase() && text.length <= 5) return text; // SAP, ETL
  return text.toLowerCase().replace(/(^|[\s/-])([a-z])/g, (m, sep, ch) => `${sep}${ch.toUpperCase()}`);
}

function lookup(part) {
  const key = keyOf(part);
  if (!key) return null;
  return index.get(key) || fuzzy(key);
}

/**
 * One typed entry -> the standard names it stands for. "AI/ML" and ".NET/.NET Core" are known whole; "DotNet / Flutter / React Native"
 * is split and each piece found; what is not in the list comes back as { label (tidied), known: false } so it can be reviewed.
 */
function canonicalise(raw) {
  const cleaned = stripNotes(raw);
  if (!cleaned) return [];
  const whole = lookup(cleaned);
  if (whole) return [{ label: whole.label, known: true }];
  const parts = cleaned.split(/\s*(?:[/,;|&+]|\band\b|\bor\b)\s*/i).map((p) => p.trim()).filter(Boolean);
  const out = [];
  for (const part of parts.length ? parts : [cleaned]) {
    if (NOISE.has(part.toLowerCase())) continue;
    const found = lookup(part);
    if (found) out.push({ label: found.label, known: true });
    else {
      const label = tidy(part);
      if (label && label.length <= 40) out.push({ label, known: false });
    }
  }
  return out;
}

/** "Java (Jaipur", "Bhopal)" were one entry split at its comma: put it back together so the note in brackets is dropped as a whole. */
function joinOpenBrackets(list) {
  const out = [];
  let open = null;
  for (const item of list) {
    const text = String(item ?? '');
    if (open !== null) {
      open += `, ${text}`;
      if (text.includes(')') || !text.trim()) { out.push(open); open = null; }
    } else if (text.includes('(') && !text.includes(')')) open = text;
    else out.push(text);
  }
  if (open !== null) out.push(open);
  return out;
}

/** A list as typed -> { labels (standard names, no repeats, in the order given), unknown (names not in the list) }. */
function normaliseList(list) {
  const seen = new Set();
  const labels = [];
  const unknown = [];
  for (const raw of joinOpenBrackets(Array.isArray(list) ? list : [])) {
    for (const { label, known } of canonicalise(raw)) {
      const key = keyOf(label);
      if (seen.has(key)) continue;
      seen.add(key);
      labels.push(label);
      if (!known) unknown.push(label);
    }
  }
  return { labels, unknown };
}

/** The names in `labels` plus everything they imply (MERN -> MongoDB, Express, React, Node.js, JavaScript), each marked direct or implied. */
function expand(labels) {
  const direct = new Set(labels.map(keyOf));
  const all = new Map(); // key -> { label, via: 'direct' | 'implied' }
  for (const label of labels) all.set(keyOf(label), { label, via: 'direct' });
  const queue = [...labels];
  while (queue.length) {
    const entry = byLabel.get(queue.shift());
    for (const implied of entry?.implies || []) {
      const key = keyOf(implied);
      if (direct.has(key) || all.has(key)) continue;
      all.set(key, { label: implied, via: 'implied' });
      queue.push(implied);
    }
  }
  return all;
}

// Words that are also names of a skill but, inside a sentence or a job title, almost never mean it.
const TEXT_STOP = new Set(['next', 'shell', 'lead', 'all', 'any', 'go', 'r', 'c', 'swift', 'express']);
const SHORT_OK = new Set(['ai', 'ml', 'qa', 'bi']);
const textForm = (value) => String(value || '').toLowerCase().replace(/[^a-z0-9+#.]+/g, ' ').replace(/\.(?=\s|$)/g, '').replace(/\s+/g, ' ').trim();
let textForms = null;
function formsForText() {
  if (textForms) return textForms;
  const rows = [];
  for (const entry of entries) {
    const names = [entry.label, ...entry.aliases];
    if (entry.label.includes(' / ')) names.push(...entry.label.split(' / '));
    for (const name of names) {
      const form = textForm(name);
      if (!form || TEXT_STOP.has(form)) continue;
      if (form.length < 3 && !/[+#]/.test(form) && !SHORT_OK.has(form)) continue;
      rows.push({ entry, form });
    }
  }
  textForms = rows.sort((a, b) => b.form.split(' ').length - a.form.split(' ').length || b.form.length - a.form.length); // "react native" is taken before "react"
  return textForms;
}

/**
 * The skills named inside free text, such as a job title ("Senior Data Engineer" -> Data Engineering, "Python Developer" -> Python),
 * in the order they appear, each once. Whole words only ("Java" is not found inside "JavaScript"); a longer name is taken before a shorter one.
 */
function skillsInText(text) {
  const words = textForm(text).split(' ').filter(Boolean);
  const used = new Array(words.length).fill(false);
  const found = [];
  for (const { entry, form } of formsForText()) {
    const parts = form.split(' ');
    for (let i = 0; i + parts.length <= words.length; i += 1) {
      if (parts.every((p, k) => words[i + k] === p && !used[i + k])) {
        for (let k = 0; k < parts.length; k += 1) used[i + k] = true; // a word belongs to one skill: "react native" is not also "react"
        found.push({ label: entry.label, at: i });
        break;
      }
    }
  }
  const seen = new Set();
  return found.sort((x, y) => x.at - y.at).map((f) => f.label).filter((label) => (seen.has(label) ? false : seen.add(label)));
}

/** For the dropdown: the whole list with its categories and aliases. */
function catalog() {
  return entries.map(({ label, category, aliases }) => ({ label, category, aliases }));
}

module.exports = { canonicalise, normaliseList, expand, catalog, keyOf, skillsInText, ENTRIES };
