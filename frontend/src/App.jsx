import { ClipboardList, History, AlarmClock, Scale, LayoutDashboard, Search, Users } from 'lucide-react'
import Portal from '../../shared/ui/Portal.jsx'
import Catalog from '../../shared/ui/Catalog.jsx'
import Requests from '../../shared/ui/Requests.jsx'
import Loans from '../../shared/ui/Loans.jsx'
import Availability from './Availability.jsx'
import Home from './Home.jsx'
import StudentLoanActions from './LoanActions.jsx'
import RequestActions from './RequestActions.jsx'
import Waitlist from '../../shared/ui/Waitlist.jsx'
import Renewals, { RenewalAction } from '../../shared/ui/Renewals.jsx'
import Policy from '../../shared/ui/Policy.jsx'

const sections = [
  { id: 'home', label: 'Tổng quan', icon: LayoutDashboard, render: props => <Home {...props} /> },
  {
    id: 'catalog', label: 'Danh mục', icon: Search,
    render: ({ user, onExpired, goTo }) => <Catalog user={user} onExpired={onExpired}
      onRequests={() => goTo('requests')} onWaitlist={() => goTo('waitlist')} Availability={Availability} />,
  },
  {
    id: 'requests', label: 'Đơn của tôi', icon: ClipboardList,
    render: ({ user, onExpired }) => <Requests user={user} onExpired={onExpired} endpoint="/requests" Actions={RequestActions} />,
  },
  { id: 'renewals', label: 'Gia hạn', icon: AlarmClock, render: props => <Renewals {...props} /> },
  { id: 'policy', label: 'Chính sách', icon: Scale, render: props => <Policy {...props} /> },
  { id: 'waitlist', label: 'Danh sách chờ', icon: Users, render: props => <Waitlist {...props} /> },
  {
    id: 'loans', label: 'Lịch sử mượn', icon: History,
    render: ({ user, onExpired }) => <Loans user={user} onExpired={onExpired} path="/loans/me" RenewalAction={RenewalAction} StudentActions={StudentLoanActions} />,
  },
]

export default function App() {
  return <Portal title="Thư viện đồ dùng học tập của CLB" roleLabel="Sinh viên" sections={sections}
    subtitle="Tìm bộ Arduino, tripod hay máy tính cầm tay, kiểm tra lịch và nhận đồ tại quầy chỉ trong vài bước." />
}
