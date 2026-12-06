import { formatDateTime } from '../../../site/format';

const MODE_OPTIONS = [{ value: 'in_person', label: 'In person' }, { value: 'online', label: 'Online' }, { value: 'hybrid', label: 'Hybrid' }];

export const EVENT_FIELDS = [
  { key: 'title', label: 'Title', type: 'text', required: true, maxLength: 200 },
  { key: 'starts_at', label: 'Starts', type: 'datetime', required: true },
  { key: 'ends_at', label: 'Ends', type: 'datetime' },
  { key: 'venue', label: 'Venue', type: 'text', nullable: true, maxLength: 300 },
  { key: 'mode', label: 'Mode', type: 'select', options: MODE_OPTIONS, default: 'in_person' },
  { key: 'registration_url', label: 'Registration link', type: 'url', nullable: true, hint: 'Must start with https://' },
  { key: 'summary', label: 'Summary', type: 'textarea', maxLength: 2000, rows: 3, wide: true },
  { key: 'body', label: 'Details', type: 'textarea', maxLength: 20000, rows: 6, wide: true },
  { key: 'image_file_id', label: 'Event image', type: 'image' },
];
export const EVENT_COLUMNS = [
  { key: 'starts_at', header: 'When', sortable: false, render: (item) => formatDateTime(item.starts_at) },
  { key: 'venue', header: 'Venue', sortable: false, render: (item) => item.venue || '—' },
];
export const EVENT_FILTERS = [
  { key: 'period', label: 'When', options: [{ value: '', label: 'All' }, { value: 'upcoming', label: 'Upcoming' }, { value: 'past', label: 'Past' }] },
  { key: 'mode', label: 'Mode', options: [{ value: '', label: 'All' }, ...MODE_OPTIONS] },
];

export const PROJECT_FIELDS = [
  { key: 'title', label: 'Title', type: 'text', required: true, maxLength: 200 },
  { key: 'project_status', label: 'Project status', type: 'select', default: 'active',
    options: [{ value: 'planned', label: 'Planned' }, { value: 'active', label: 'Active' }, { value: 'completed', label: 'Completed' }, { value: 'paused', label: 'Paused' }] },
  { key: 'summary', label: 'Summary', type: 'textarea', maxLength: 2000, rows: 3, wide: true },
  { key: 'body', label: 'Details', type: 'textarea', maxLength: 20000, rows: 6, wide: true },
  { key: 'tags', label: 'Tags', type: 'tags', hint: 'Separate with commas.' },
  { key: 'repo_url', label: 'Repository link', type: 'url', nullable: true },
  { key: 'demo_url', label: 'Demo link', type: 'url', nullable: true },
  { key: 'image_file_id', label: 'Image', type: 'image' },
];
export const PROJECT_COLUMNS = [{ key: 'project_status', header: 'Stage', sortable: false, render: (item) => item.project_status }];

export const DOMAIN_FIELDS = [
  { key: 'title', label: 'Title', type: 'text', required: true, maxLength: 160 },
  { key: 'icon', label: 'Icon name', type: 'text', nullable: true, maxLength: 60, hint: 'Lowercase letters, digits and hyphens.' },
  { key: 'summary', label: 'Summary', type: 'textarea', maxLength: 2000, rows: 3, wide: true },
];

export const PERSON_FIELDS = [
  { key: 'name', label: 'Name', type: 'text', required: true, maxLength: 160 },
  { key: 'role_title', label: 'Role', type: 'text', maxLength: 160 },
  { key: 'department', label: 'Department', type: 'text', nullable: true, maxLength: 160 },
  { key: 'photo_file_id', label: 'Photo', type: 'image' },
  { key: 'bio', label: 'Biography', type: 'textarea', nullable: true, maxLength: 3000, rows: 4, wide: true },
  { key: 'links', label: 'Links', type: 'links', hint: 'One per line, for example LinkedIn: https://…' },
];
export const PERSON_COLUMNS = [{ key: 'role_title', header: 'Role', sortable: false, render: (item) => item.role_title || '—' }];

export const FAQ_FIELDS = [
  { key: 'question', label: 'Question', type: 'text', required: true, maxLength: 300 },
  { key: 'answer', label: 'Answer', type: 'textarea', required: true, maxLength: 4000, rows: 5, wide: true },
  { key: 'keywords', label: 'Keywords', type: 'tags', hint: 'Separate with commas.' },
];

export const ACHIEVEMENT_FIELDS = [
  { key: 'title', label: 'Title', type: 'text', required: true, maxLength: 300 },
  { key: 'achievement_type', label: 'Type', type: 'select', default: 'individual', options: [{ value: 'individual', label: 'Individual' }, { value: 'team', label: 'Team' }] },
  { key: 'event_name', label: 'Event', type: 'text', maxLength: 300 },
  { key: 'event_date', label: 'Date', type: 'date', nullable: true },
  { key: 'category', label: 'Category', type: 'text', maxLength: 100 },
  { key: 'position', label: 'Position', type: 'text', maxLength: 100 },
  { key: 'visibility', label: 'Visibility', type: 'select', default: 'BOTH', options: [
    { value: 'PUBLIC', label: 'Public (website only)' }, { value: 'STUDENTS_ONLY', label: 'Students only (portal)' },
    { value: 'BOTH', label: 'Public and students' }, { value: 'PRIVATE', label: 'Private (administrators)' }] },
  { key: 'summary', label: 'Summary', type: 'textarea', maxLength: 5000, rows: 3, wide: true },
  { key: 'award_details', label: 'Award details', type: 'textarea', maxLength: 2000, rows: 2, wide: true },
  { key: 'image_file_id', label: 'Image', type: 'image' },
];
export const ACHIEVEMENT_COLUMNS = [
  { key: 'event_name', header: 'Event', sortable: false, render: (item) => item.event_name || '—' },
  { key: 'visibility', header: 'Visibility', sortable: false, render: (item) => item.visibility },
];
