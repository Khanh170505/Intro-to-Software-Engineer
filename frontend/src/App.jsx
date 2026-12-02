import Portal from '../../shared/ui/Portal.jsx'
import Catalog from '../../shared/ui/Catalog.jsx'
import Requests from '../../shared/ui/Requests.jsx'
import Loans from '../../shared/ui/Loans.jsx'
import Availability from './Availability.jsx'
import RequestActions from './RequestActions.jsx'

const sections = [
  {
    id: 'catalog', label: 'Danh mục',
    render: ({ user, onExpired, goTo }) => <Catalog user={user} onExpired={onExpired}
      onRequests={() => goTo('requests')} Availability={Availability} />,
  },
  {
    id: 'requests', label: 'Đơn của tôi',
    render: ({ user, onExpired }) => <Requests user={user} onExpired={onExpired} endpoint="/requests" Actions={RequestActions} />,
  },
  {
    id: 'loans', label: 'Lịch sử mượn',
    render: ({ user, onExpired }) => <Loans user={user} onExpired={onExpired} path="/loans/me" />,
  },
]

export default function App() {
  return <Portal title="Thư viện đồ dùng sinh viên" roleLabel="Sinh viên" sections={sections} />
}
