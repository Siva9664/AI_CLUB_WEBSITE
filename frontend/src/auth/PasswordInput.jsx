import { forwardRef, useState } from 'react';
import { Eye, EyeOff, LockKeyhole } from 'lucide-react';
import { Input } from '../ui';

export const PasswordInput = forwardRef(function PasswordInput(props, ref) {
  const [visible, setVisible] = useState(false);
  return <Input ref={ref} {...props} type={visible ? 'text' : 'password'} icon={LockKeyhole} className="pr-12"
    action={<button type="button" className="ui-icon-btn ui-icon-btn--sm ui-icon-btn--ghost" onClick={() => setVisible((value) => !value)} aria-label={visible ? 'Hide password' : 'Show password'} aria-pressed={visible}>{visible ? <EyeOff size={16} aria-hidden="true" /> : <Eye size={16} aria-hidden="true" />}</button>} />;
});
