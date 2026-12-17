export type Animal = 'bunny' | 'cat' | 'dog' | 'bear';
export type Currency = 'USD' | 'CNY';
type Created = { created_at: string };
export type Member = Created & { user_id: string };
export type SpaceMember = Member & { space_id: string; role: string };
export type Profile = Member & { display_name: string; animal: Animal; color: string };
export type ProfileInput = Pick<Profile, 'display_name' | 'animal' | 'color'>;
export type List = Created & { id: string; name: string; fx_cny_per_usd: number; default_tax_rate: number; created_by: string };
export type Budget = Member & { list_id: string; amount_usd: number; forwarding_amount: number | null; forwarding_currency: Currency | null; forwarding_paid: boolean };
export type Item = Created & { id: string; list_id: string; owner_id: string; name: string; priority: 'must' | 'want' | 'if_deal'; quantity: number; coupon_code: string | null; deadline: string | null; notes: string | null; status: 'want' | 'ordered' | 'arrived' | 'cancelled' | 'returned'; chosen_option_id: string | null; actual_amount: number | null; actual_currency: Currency | null; main_photo_id: string | null; updated_at: string };
export type Option = Created & { id: string; item_id: string; variant: string | null; store: string | null; price: number; currency: Currency; url: string | null; channel: 'online' | 'in_person'; address: string | null; map_url: string | null; hours_note: string | null; tax_rate: number | null; shipping_amount: number | null; shipping_currency: Currency | null; price_checked_at: string };
export type Photo = Created & { id: string; item_id: string; option_id: string | null; owner_id: string; path_full: string; path_thumb: string; width: number; height: number };
export type Comment = Created & { id: string; item_id: string; author_id: string; body: string };
export type Reaction = Member & { item_id: string; emoji: 'heart' | 'love' | 'meh' | 'no' };
export type PhotoPaths = Pick<Photo, 'path_full' | 'path_thumb'>;
export type Trip = Created & {
  id: string;
  name: string;
  start_date: string;
  end_date: string;
  budget_usd: number | null;
  created_by: string;
};
export type TripEntry = Created & {
  id: string;
  trip_id: string;
  title: string;
  day_number: number | null;
  time: string | null;
  address: string | null;
  notes: string | null;
  link: string | null;
  cost_usd: number | null;
  is_stay: boolean;
  end_day_number: number | null;
  created_by: string;
  updated_at: string;
};

type TripListRow = Created & { id: string; trip_id: string; name: string; created_by: string };
export type TripTodo = TripListRow & { done: boolean; assignee_id: string | null };
// Older cached checks and the packing creation RPC can omit bringing.
export type TripPackingCheck = { member_id: string; checked: boolean; bringing?: boolean };
export type TripPackingItem = TripListRow & { checks: TripPackingCheck[] };
export type TripExpense = TripListRow & { amount_usd: number };
