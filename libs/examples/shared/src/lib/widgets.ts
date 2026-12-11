/**
 * What the demo model draws with CopilotKit's standard components (A2UI). The examples give the
 * model all of them; a small model with a short context does better with a few
 * (`standardUI.omit([...])`).
 */
const CATALOG = 'copilotkit/standard@1';

/** One A2UI surface: `components` flat, the one with id `root` is drawn. */
function surface(components: readonly Record<string, unknown>[]) {
  return {
    messages: [
      {
        version: '1.0',
        createSurface: { surfaceId: 'demo', catalogId: CATALOG, components },
      },
    ],
  };
}

/** "map": the stops of the Vienna trip on a map, joined by a route. */
export const viennaMap = surface([
  {
    id: 'root',
    component: 'Map',
    route: true,
    markers: [
      { label: 'St. Stephen’s Cathedral', lat: 48.2085, lng: 16.3731 },
      { label: 'Naschmarkt', lat: 48.1985, lng: 16.3632 },
      { label: 'Schönbrunn Palace', lat: 48.1845, lng: 16.3122 },
      { label: 'Prater', lat: 48.2166, lng: 16.3964 },
    ],
  },
]);

/** "sign-up": a form in a Card, with each input the example keeps. */
export const signUpForm = surface([
  { id: 'root', component: 'Card', children: ['title', 'form'] },
  { id: 'title', component: 'Title', text: 'Create your account' },
  {
    id: 'form',
    component: 'Form',
    children: ['name', 'country', 'newsletter', 'age', 'plan', 'submit'],
    onSubmit: {
      event: {
        name: 'signUp',
        context: {
          name: { '@path': '/name' },
          country: { '@path': '/country' },
          newsletter: { '@path': '/newsletter' },
          age: { '@path': '/age' },
        },
      },
    },
  },
  {
    id: 'name',
    component: 'TextField',
    label: 'Name',
    value: { '@path': '/name' },
  },
  {
    id: 'country',
    component: 'Select',
    label: 'Country',
    options: ['Austria', 'Germany', 'Switzerland'],
    value: { '@path': '/country' },
  },
  {
    id: 'newsletter',
    component: 'CheckBox',
    label: 'Send me the newsletter',
    value: { '@path': '/newsletter' },
  },
  {
    id: 'age',
    component: 'Slider',
    label: 'Age',
    min: 18,
    max: 99,
    value: { '@path': '/age' },
  },
  { id: 'plan', component: 'Badge', label: 'Free plan' },
  {
    id: 'submit',
    component: 'Button',
    label: 'Sign up',
    variant: 'primary',
    submit: true,
  },
]);

/** "sales": a titled bar chart. */
export const salesChart = surface([
  { id: 'root', component: 'Column', children: ['title', 'chart'] },
  { id: 'title', component: 'Title', text: 'Sales by quarter' },
  {
    id: 'chart',
    component: 'Chart',
    chartType: 'bar',
    xKey: 'quarter',
    series: [{ key: 'sales', label: 'Sales (k€)' }],
    yAxis: { min: 0 },
    data: [
      { quarter: 'Q1', sales: 120 },
      { quarter: 'Q2', sales: 150 },
      { quarter: 'Q3', sales: 135 },
      { quarter: 'Q4', sales: 190 },
    ],
  },
]);
