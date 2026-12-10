import Portal from '../../shared/ui/Portal.jsx'
import Catalog from '../../shared/ui/Catalog.jsx'
import Requests from '../../shared/ui/Requests.jsx'
import Loans from '../../shared/ui/Loans.jsx'
import Availability from './Availability.jsx'
import RequestActions from './RequestActions.jsx'
import Waitlist from '../../shared/ui/Waitlist.jsx'
import Renewals, { RenewalAction } from '../../shared/ui/Renewals.jsx'
import Policy from '../../shared/ui/Policy.jsx'

const sections = [
  {
    id: 'catalog', label: 'Danh mục',
    render: ({ user, onExpired, goTo }) => <Catalog user={user} onExpired={onExpired}
      onRequests={() => goTo('requests')} onWaitlist={() => goTo('waitlist')} Availability={Availability} />,
  },
  {
    id: 'requests', label: 'Đơn của tôi',
    render: ({ user, onExpired }) => <Requests user={user} onExpired={onExpired} endpoint="/requests" Actions={RequestActions} />,
  },
  {
    id: 'loans', label: 'Lịch sử mượn',
    render: ({ user, onExpired }) => <Loans user={user} onExpired={onExpired} path="/loans/me" RenewalAction={RenewalAction} />,
  },
  { id: 'waitlist', label: 'Hàng chờ', render: props => <Waitlist {...props} /> },
  { id: 'renewals', label: 'Gia hạn', render: props => <Renewals {...props} /> },
  { id: 'policy', label: 'Chính sách', render: props => <Policy {...props} /> },
]

export default function App() {
  return <Portal title="Thư viện đồ dùng sinh viên" roleLabel="Sinh viên" sections={sections} />
}
