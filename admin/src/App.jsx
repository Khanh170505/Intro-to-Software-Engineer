import Portal from '../../shared/ui/Portal.jsx'
import Catalog from '../../shared/ui/Catalog.jsx'
import Requests from '../../shared/ui/Requests.jsx'
import Loans from '../../shared/ui/Loans.jsx'
import { api } from '../../shared/lib/api.js'
import { ModelForm, UnitForm } from './InventoryForms.jsx'
import RequestActions from './RequestActions.jsx'
import { FineActions, ReturnAction } from './LoanActions.jsx'
import Waitlist from '../../shared/ui/Waitlist.jsx'
import Renewals from '../../shared/ui/Renewals.jsx'
import Policy from '../../shared/ui/Policy.jsx'
import Qr, { QrBadge } from './Qr.jsx'

const inventory = {
  ModelForm,
  UnitForm,
  UnitExtra: QrBadge,
  addModel(body, csrfToken) {
    return api('/admin/items', { method: 'POST', body, csrfToken })
  },
  saveUnit(modelId, unitId, body, csrfToken) {
    const path = unitId ? '/admin/units/' + unitId : '/admin/items/' + modelId + '/units'
    return api(path, { method: unitId ? 'PATCH' : 'POST', body, csrfToken })
  },
}

const sections = [
  {
    id: 'catalog', label: 'Quản lý kho',
    render: ({ user, onExpired }) => <Catalog user={user} onExpired={onExpired} inventory={inventory} />,
  },
  {
    id: 'requests', label: 'Duyệt yêu cầu',
    render: ({ user, onExpired }) => <Requests user={user} onExpired={onExpired}
      manager endpoint="/admin/requests" Actions={RequestActions} />,
  },
  {
    id: 'loans', label: 'Lượt mượn',
    render: ({ user, onExpired }) => <Loans user={user} onExpired={onExpired}
      manager path="/admin/reports/loans" FineActions={FineActions} ReturnAction={ReturnAction} />,
  },
  { id: 'waitlist', label: 'Hàng chờ', render: props => <Waitlist {...props} manager /> },
  { id: 'renewals', label: 'Gia hạn', render: props => <Renewals {...props} manager /> },
  { id: 'policy', label: 'Chính sách', render: props => <Policy {...props} manager /> },
  { id: 'qr', label: 'Quét QR', render: props => <Qr {...props} /> },
]

export default function App() {
  return <Portal title="Quản lý kho CampusShare" roleLabel="Quản lý kho" sections={sections} />
}
