import Layout from './components/Layout.js';
import { pageFor } from './routes.js';

export default function App({ page, props }) {
  const Page = pageFor(page);
  return (
    <Layout site={props.site} path={props.path}>
      <Page {...props} />
    </Layout>
  );
}
