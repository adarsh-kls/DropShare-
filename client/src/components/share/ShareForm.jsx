import React from 'react';

export default function ShareForm({ children, onSubmit }) {
  return <form className="share-form" onSubmit={onSubmit}>{children}</form>;
}
