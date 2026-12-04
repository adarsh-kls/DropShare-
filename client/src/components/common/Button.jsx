import React from 'react';

export default function Button({ children, variant = 'primary-button', ...props }) {
  return <button className={variant} {...props}>{children}</button>;
}
