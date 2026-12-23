export interface AddressForm {
  house: string
  street: string
  landmark: string
  pincode: string
}

export const composeAddress = ({ house, street, landmark, pincode }: AddressForm) =>
  [house, street, landmark && `near ${landmark}`, pincode]
    .map((part) => part.trim().replace(/[\s,]+$/, ''))
    .filter(Boolean)
    .join(', ')
