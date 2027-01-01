/**
 * Supabase database types for the public schema (P05 AR-12).
 * Generated from the live schema (information_schema export, 2026-10-05) and the foreign
 * keys in supabase/schema.sql + migrations, in the format `supabase gen types` produces.
 * Regenerate after every migration that changes columns or functions:
 * `npx supabase gen types typescript --project-id <ref> --schema public` (needs the
 * Developer role or higher on the Supabase project), or update the affected table by hand.
 */
export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[];

export type Database = {
  public: {
    Tables: {
      // Phase 2, Milestone 1 (20261219_sales_foundations)
      neighbourhoods: {
        Row: {
          id: string;
          territory_id: string;
          name: string;
          zips: string[];
          notes: string | null;
          active: boolean;
          created_by: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          territory_id: string;
          name: string;
          zips?: string[];
          notes?: string | null;
          active?: boolean;
          created_by?: string | null;
          created_at?: string;
        };
        Update: {
          id?: string;
          territory_id?: string;
          name?: string;
          zips?: string[];
          notes?: string | null;
          active?: boolean;
          created_by?: string | null;
          created_at?: string;
        };
        Relationships: [];
      };
      // Door lists (20270102_doors)
      doors: {
        Row: {
          id: string;
          territory_id: string;
          neighbourhood_id: string;
          block: number | null;
          street: string;
          unit: string | null;
          zip: string;
          door_key: string;
          home_key: string;
          kind: string;
          business_name: string | null;
          active: boolean;
          created_by: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          territory_id: string;
          neighbourhood_id: string;
          block?: number | null;
          street: string;
          unit?: string | null;
          zip: string;
          door_key: string;
          home_key: string;
          kind?: string;
          business_name?: string | null;
          active?: boolean;
          created_by?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          territory_id?: string;
          neighbourhood_id?: string;
          block?: number | null;
          street?: string;
          unit?: string | null;
          zip?: string;
          door_key?: string;
          home_key?: string;
          kind?: string;
          business_name?: string | null;
          active?: boolean;
          created_by?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      sales_assignments: {
        Row: {
          id: string;
          assignment_date: string;
          associate_id: string;
          rep_code: string | null;
          territory_id: string;
          neighbourhood_id: string | null;
          target_doors: number;
          target_prospects: number;
          target_bookings: number;
          notes: string | null;
          created_by: string | null;
          created_at: string;
          blocks: number[];
        };
        Insert: {
          id?: string;
          assignment_date: string;
          associate_id: string;
          rep_code?: string | null;
          territory_id: string;
          neighbourhood_id?: string | null;
          target_doors?: number;
          target_prospects?: number;
          target_bookings?: number;
          notes?: string | null;
          created_by?: string | null;
          created_at?: string;
          blocks?: number[];
        };
        Update: {
          id?: string;
          assignment_date?: string;
          associate_id?: string;
          rep_code?: string | null;
          territory_id?: string;
          neighbourhood_id?: string | null;
          target_doors?: number;
          target_prospects?: number;
          target_bookings?: number;
          notes?: string | null;
          created_by?: string | null;
          created_at?: string;
          blocks?: number[];
        };
        Relationships: [];
      };
      prospects: {
        Row: {
          id: string;
          client_id: string | null;
          full_name: string;
          phone: string | null;
          email: string | null;
          street: string | null;
          unit: string | null;
          city: string | null;
          state: string | null;
          zip: string | null;
          home_key: string | null;
          territory_id: string | null;
          stage: string;
          interest: string | null;
          source: string;
          owner_id: string | null;
          rep_code: string | null;
          customer_id: string | null;
          duplicate_of: string | null;
          merged_at: string | null;
          merged_by: string | null;
          erased_at: string | null;
          is_test: boolean;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          client_id?: string | null;
          full_name: string;
          phone?: string | null;
          email?: string | null;
          street?: string | null;
          unit?: string | null;
          city?: string | null;
          state?: string | null;
          zip?: string | null;
          home_key?: string | null;
          territory_id?: string | null;
          stage?: string;
          interest?: string | null;
          source?: string;
          owner_id?: string | null;
          rep_code?: string | null;
          customer_id?: string | null;
          duplicate_of?: string | null;
          merged_at?: string | null;
          merged_by?: string | null;
          erased_at?: string | null;
          is_test?: boolean;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          client_id?: string | null;
          full_name?: string;
          phone?: string | null;
          email?: string | null;
          street?: string | null;
          unit?: string | null;
          city?: string | null;
          state?: string | null;
          zip?: string | null;
          home_key?: string | null;
          territory_id?: string | null;
          stage?: string;
          interest?: string | null;
          source?: string;
          owner_id?: string | null;
          rep_code?: string | null;
          customer_id?: string | null;
          duplicate_of?: string | null;
          merged_at?: string | null;
          merged_by?: string | null;
          erased_at?: string | null;
          is_test?: boolean;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      sales_visits: {
        Row: {
          id: string;
          client_id: string;
          associate_id: string;
          assignment_id: string | null;
          prospect_id: string | null;
          street: string | null;
          unit: string | null;
          zip: string | null;
          home_key: string | null;
          territory_id: string | null;
          outcome: string;
          notes: string | null;
          is_test: boolean;
          recorded_at: string;
          created_at: string;
        };
        Insert: {
          id?: string;
          client_id: string;
          associate_id: string;
          assignment_id?: string | null;
          prospect_id?: string | null;
          street?: string | null;
          unit?: string | null;
          zip?: string | null;
          home_key?: string | null;
          territory_id?: string | null;
          outcome: string;
          notes?: string | null;
          is_test?: boolean;
          recorded_at: string;
          created_at?: string;
        };
        Update: {
          id?: string;
          client_id?: string;
          associate_id?: string;
          assignment_id?: string | null;
          prospect_id?: string | null;
          street?: string | null;
          unit?: string | null;
          zip?: string | null;
          home_key?: string | null;
          territory_id?: string | null;
          outcome?: string;
          notes?: string | null;
          is_test?: boolean;
          recorded_at?: string;
          created_at?: string;
        };
        Relationships: [];
      };
      sales_materials: {
        Row: {
          id: string;
          name: string;
          unit_cost: number | null;
          active: boolean;
          created_at: string;
        };
        Insert: {
          id?: string;
          name: string;
          unit_cost?: number | null;
          active?: boolean;
          created_at?: string;
        };
        Update: {
          id?: string;
          name?: string;
          unit_cost?: number | null;
          active?: boolean;
          created_at?: string;
        };
        Relationships: [];
      };
      material_issues: {
        Row: {
          id: string;
          client_id: string | null;
          material_id: string;
          quantity: number;
          associate_id: string;
          kind: string;
          prospect_id: string | null;
          visit_id: string | null;
          created_by: string | null;
          created_at: string;
          street: string | null;
          unit: string | null;
          zip: string | null;
          home_key: string | null;
          territory_id: string | null;
          is_test: boolean;
          recorded_at: string;
        };
        Insert: {
          id?: string;
          client_id?: string | null;
          material_id: string;
          quantity: number;
          associate_id: string;
          kind: string;
          prospect_id?: string | null;
          visit_id?: string | null;
          created_by?: string | null;
          created_at?: string;
          street?: string | null;
          unit?: string | null;
          zip?: string | null;
          home_key?: string | null;
          territory_id?: string | null;
          is_test?: boolean;
          recorded_at?: string;
        };
        Update: {
          id?: string;
          client_id?: string | null;
          material_id?: string;
          quantity?: number;
          associate_id?: string;
          kind?: string;
          prospect_id?: string | null;
          visit_id?: string | null;
          created_by?: string | null;
          created_at?: string;
          street?: string | null;
          unit?: string | null;
          zip?: string | null;
          home_key?: string | null;
          territory_id?: string | null;
          is_test?: boolean;
          recorded_at?: string;
        };
        Relationships: [];
      };
      follow_ups: {
        Row: {
          id: string;
          client_id: string | null;
          prospect_id: string;
          owner_id: string | null;
          due_at: string;
          channel: string;
          status: string;
          outcome: string | null;
          created_at: string;
          completed_at: string | null;
        };
        Insert: {
          id?: string;
          client_id?: string | null;
          prospect_id: string;
          owner_id?: string | null;
          due_at: string;
          channel: string;
          status?: string;
          outcome?: string | null;
          created_at?: string;
          completed_at?: string | null;
        };
        Update: {
          id?: string;
          client_id?: string | null;
          prospect_id?: string;
          owner_id?: string | null;
          due_at?: string;
          channel?: string;
          status?: string;
          outcome?: string | null;
          created_at?: string;
          completed_at?: string | null;
        };
        Relationships: [];
      };
      consent_records: {
        Row: {
          id: string;
          prospect_id: string | null;
          customer_id: string | null;
          channel: string;
          purpose: string;
          granted: boolean;
          wording_version: string;
          method: string;
          captured_by: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          prospect_id?: string | null;
          customer_id?: string | null;
          channel: string;
          purpose?: string;
          granted: boolean;
          wording_version: string;
          method: string;
          captured_by?: string | null;
          created_at?: string;
        };
        Update: {
          id?: string;
          prospect_id?: string | null;
          customer_id?: string | null;
          channel?: string;
          purpose?: string;
          granted?: boolean;
          wording_version?: string;
          method?: string;
          captured_by?: string | null;
          created_at?: string;
        };
        Relationships: [];
      };
      contact_suppressions: {
        Row: {
          id: string;
          kind: string;
          value: string;
          reason: string;
          source: string;
          created_by: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          kind: string;
          value: string;
          reason: string;
          source: string;
          created_by?: string | null;
          created_at?: string;
        };
        Update: {
          id?: string;
          kind?: string;
          value?: string;
          reason?: string;
          source?: string;
          created_by?: string | null;
          created_at?: string;
        };
        Relationships: [];
      };
      addresses: {
        Row: {
          id: string;
          customer_id: string;
          street: string;
          unit: string | null;
          city: string;
          state: string;
          zip: string;
          lat: number | null;
          lng: number | null;
          is_default: boolean;
          delivery_notes: string | null;
          zone_id: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          customer_id: string;
          street: string;
          unit?: string | null;
          city?: string;
          state?: string;
          zip: string;
          lat?: number | null;
          lng?: number | null;
          is_default?: boolean;
          delivery_notes?: string | null;
          zone_id?: string | null;
          created_at?: string;
        };
        Update: {
          id?: string;
          customer_id?: string;
          street?: string;
          unit?: string | null;
          city?: string;
          state?: string;
          zip?: string;
          lat?: number | null;
          lng?: number | null;
          is_default?: boolean;
          delivery_notes?: string | null;
          zone_id?: string | null;
          created_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'addresses_customer_id_fkey';
            columns: ['customer_id'];
            isOneToOne: false;
            referencedRelation: 'customers';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'addresses_zone_id_fkey';
            columns: ['zone_id'];
            isOneToOne: false;
            referencedRelation: 'zones';
            referencedColumns: ['id'];
          },
        ];
      };
      admin_audit_logs: {
        Row: {
          id: string;
          admin_id: string | null;
          admin_email: string;
          action: string;
          target_type: string;
          target_id: string;
          details: Json | null;
          ip_address: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          admin_id?: string | null;
          admin_email: string;
          action: string;
          target_type: string;
          target_id: string;
          details?: Json | null;
          ip_address?: string | null;
          created_at?: string;
        };
        Update: {
          id?: string;
          admin_id?: string | null;
          admin_email?: string;
          action?: string;
          target_type?: string;
          target_id?: string;
          details?: Json | null;
          ip_address?: string | null;
          created_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'admin_audit_logs_admin_id_fkey';
            columns: ['admin_id'];
            isOneToOne: false;
            referencedRelation: 'customers';
            referencedColumns: ['id'];
          },
        ];
      };
      claims: {
        Row: {
          id: string;
          order_id: string;
          customer_id: string;
          issue_type: string;
          description: string;
          photo_urls: string[] | null;
          status: string;
          resolution_notes: string | null;
          created_at: string;
          updated_at: string;
          refund_amount: number | null;
          square_refund_id: string | null;
        };
        Insert: {
          id?: string;
          order_id: string;
          customer_id: string;
          issue_type: string;
          description: string;
          photo_urls?: string[] | null;
          status?: string;
          resolution_notes?: string | null;
          created_at?: string;
          updated_at?: string;
          refund_amount?: number | null;
          square_refund_id?: string | null;
        };
        Update: {
          id?: string;
          order_id?: string;
          customer_id?: string;
          issue_type?: string;
          description?: string;
          photo_urls?: string[] | null;
          status?: string;
          resolution_notes?: string | null;
          created_at?: string;
          updated_at?: string;
          refund_amount?: number | null;
          square_refund_id?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: 'claims_customer_id_fkey';
            columns: ['customer_id'];
            isOneToOne: false;
            referencedRelation: 'customers';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'claims_order_id_fkey';
            columns: ['order_id'];
            isOneToOne: false;
            referencedRelation: 'orders';
            referencedColumns: ['id'];
          },
        ];
      };
      commercial_accounts: {
        Row: {
          id: string;
          business_name: string;
          contact_name: string;
          contact_email: string;
          contact_phone: string;
          billing_email: string | null;
          rate_card_id: string | null;
          payment_terms: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          business_name: string;
          contact_name: string;
          contact_email: string;
          contact_phone: string;
          billing_email?: string | null;
          rate_card_id?: string | null;
          payment_terms?: string | null;
          created_at?: string;
        };
        Update: {
          id?: string;
          business_name?: string;
          contact_name?: string;
          contact_email?: string;
          contact_phone?: string;
          billing_email?: string | null;
          rate_card_id?: string | null;
          payment_terms?: string | null;
          created_at?: string;
        };
        Relationships: [];
      };
      customer_preferences: {
        Row: {
          customer_id: string;
          starch_level: string | null;
          fold_vs_hang: string | null;
          detergent_sensitivity: string | null;
          gate_code: string | null;
          delivery_instructions: string | null;
          special_notes: string | null;
          updated_at: string;
        };
        Insert: {
          customer_id: string;
          starch_level?: string | null;
          fold_vs_hang?: string | null;
          detergent_sensitivity?: string | null;
          gate_code?: string | null;
          delivery_instructions?: string | null;
          special_notes?: string | null;
          updated_at?: string;
        };
        Update: {
          customer_id?: string;
          starch_level?: string | null;
          fold_vs_hang?: string | null;
          detergent_sensitivity?: string | null;
          gate_code?: string | null;
          delivery_instructions?: string | null;
          special_notes?: string | null;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'customer_preferences_customer_id_fkey';
            columns: ['customer_id'];
            isOneToOne: true;
            referencedRelation: 'customers';
            referencedColumns: ['id'];
          },
        ];
      };
      customers: {
        Row: {
          id: string;
          auth_id: string | null;
          email: string;
          phone: string | null;
          full_name: string;
          role: string;
          created_at: string;
          updated_at: string;
          sms_consent: boolean;
          sms_promotions_consent: boolean;
          sms_consent_at: string | null;
          square_customer_id: string | null;
          phone_verified_at: string | null;
          order_two_nudged_at: string | null;
          rep_code: string | null;
          rep_code_at: string | null;
          marketing_source: string | null;
          marketing_channel: string | null;
          marketing_source_at: string | null;
        };
        Insert: {
          id?: string;
          auth_id?: string | null;
          email: string;
          phone?: string | null;
          full_name: string;
          role?: string;
          created_at?: string;
          updated_at?: string;
          sms_consent?: boolean;
          sms_promotions_consent?: boolean;
          sms_consent_at?: string | null;
          square_customer_id?: string | null;
          phone_verified_at?: string | null;
          order_two_nudged_at?: string | null;
          rep_code?: string | null;
          rep_code_at?: string | null;
          marketing_source?: string | null;
          marketing_channel?: string | null;
          marketing_source_at?: string | null;
        };
        Update: {
          id?: string;
          auth_id?: string | null;
          email?: string;
          phone?: string | null;
          full_name?: string;
          role?: string;
          created_at?: string;
          updated_at?: string;
          sms_consent?: boolean;
          sms_promotions_consent?: boolean;
          sms_consent_at?: string | null;
          square_customer_id?: string | null;
          phone_verified_at?: string | null;
          order_two_nudged_at?: string | null;
          rep_code?: string | null;
          rep_code_at?: string | null;
          marketing_source?: string | null;
          marketing_channel?: string | null;
          marketing_source_at?: string | null;
        };
        Relationships: [];
      };
      error_logs: {
        Row: {
          id: string;
          error_type: string;
          message: string;
          user_id: string | null;
          route: string | null;
          stack_trace: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          error_type: string;
          message: string;
          user_id?: string | null;
          route?: string | null;
          stack_trace?: string | null;
          created_at?: string;
        };
        Update: {
          id?: string;
          error_type?: string;
          message?: string;
          user_id?: string | null;
          route?: string | null;
          stack_trace?: string | null;
          created_at?: string;
        };
        Relationships: [];
      };
      garment_photos: {
        Row: {
          id: string;
          order_id: string;
          order_item_id: string | null;
          photo_type: string;
          photo_url: string;
          condition_notes: string | null;
          captured_by: string | null;
          captured_at: string;
        };
        Insert: {
          id?: string;
          order_id: string;
          order_item_id?: string | null;
          photo_type: string;
          photo_url: string;
          condition_notes?: string | null;
          captured_by?: string | null;
          captured_at?: string;
        };
        Update: {
          id?: string;
          order_id?: string;
          order_item_id?: string | null;
          photo_type?: string;
          photo_url?: string;
          condition_notes?: string | null;
          captured_by?: string | null;
          captured_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'garment_photos_order_id_fkey';
            columns: ['order_id'];
            isOneToOne: false;
            referencedRelation: 'orders';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'garment_photos_order_item_id_fkey';
            columns: ['order_item_id'];
            isOneToOne: false;
            referencedRelation: 'order_items';
            referencedColumns: ['id'];
          },
        ];
      };
      messages: {
        Row: {
          id: string;
          customer_id: string;
          channel: string;
          direction: string;
          body: string;
          order_id: string | null;
          stage: string | null;
          media_url: string | null;
          mode: string | null;
          external_id: string | null;
          from_address: string | null;
          to_address: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          customer_id: string;
          channel: string;
          direction: string;
          body?: string;
          order_id?: string | null;
          stage?: string | null;
          media_url?: string | null;
          mode?: string | null;
          external_id?: string | null;
          from_address?: string | null;
          to_address?: string | null;
          created_at?: string;
        };
        Update: {
          id?: string;
          customer_id?: string;
          channel?: string;
          direction?: string;
          body?: string;
          order_id?: string | null;
          stage?: string | null;
          media_url?: string | null;
          mode?: string | null;
          external_id?: string | null;
          from_address?: string | null;
          to_address?: string | null;
          created_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'messages_customer_id_fkey';
            columns: ['customer_id'];
            isOneToOne: false;
            referencedRelation: 'customers';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'messages_order_id_fkey';
            columns: ['order_id'];
            isOneToOne: false;
            referencedRelation: 'orders';
            referencedColumns: ['id'];
          },
        ];
      };
      order_events: {
        Row: {
          id: string;
          order_id: string;
          status: string;
          timestamp: string;
          note: string | null;
          triggered_by: string | null;
        };
        Insert: {
          id?: string;
          order_id: string;
          status: string;
          timestamp?: string;
          note?: string | null;
          triggered_by?: string | null;
        };
        Update: {
          id?: string;
          order_id?: string;
          status?: string;
          timestamp?: string;
          note?: string | null;
          triggered_by?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: 'order_events_order_id_fkey';
            columns: ['order_id'];
            isOneToOne: false;
            referencedRelation: 'orders';
            referencedColumns: ['id'];
          },
        ];
      };
      order_items: {
        Row: {
          id: string;
          order_id: string;
          garment_type: string;
          service_type: string;
          quantity: number;
          unit_price: number;
          subtotal: number;
          notes: string | null;
          details: Json | null;
          quote_status: string;
          quoted_unit_price: number | null;
          quote_requested_at: string | null;
          quote_reminder_stage: number;
          quote_decided_at: string | null;
        };
        Insert: {
          id?: string;
          order_id: string;
          garment_type: string;
          service_type?: string;
          quantity?: number;
          unit_price: number;
          subtotal: number;
          notes?: string | null;
          details?: Json | null;
          quote_status?: string;
          quoted_unit_price?: number | null;
          quote_requested_at?: string | null;
          quote_reminder_stage?: number;
          quote_decided_at?: string | null;
        };
        Update: {
          id?: string;
          order_id?: string;
          garment_type?: string;
          service_type?: string;
          quantity?: number;
          unit_price?: number;
          subtotal?: number;
          notes?: string | null;
          details?: Json | null;
          quote_status?: string;
          quoted_unit_price?: number | null;
          quote_requested_at?: string | null;
          quote_reminder_stage?: number;
          quote_decided_at?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: 'order_items_order_id_fkey';
            columns: ['order_id'];
            isOneToOne: false;
            referencedRelation: 'orders';
            referencedColumns: ['id'];
          },
        ];
      };
      app_settings: {
        Row: {
          key: string;
          value: Json;
          updated_at: string;
          updated_by: string | null;
        };
        Insert: {
          key: string;
          value: Json;
          updated_at?: string;
          updated_by?: string | null;
        };
        Update: {
          key?: string;
          value?: Json;
          updated_at?: string;
          updated_by?: string | null;
        };
        Relationships: [];
      };
      distance_cache: {
        Row: {
          address_key: string;
          miles: number;
          created_at: string;
        };
        Insert: {
          address_key: string;
          miles: number;
          created_at?: string;
        };
        Update: {
          address_key?: string;
          miles?: number;
          created_at?: string;
        };
        Relationships: [];
      };
      route_cycles: {
        Row: {
          run_date: string;
          band: string;
          status: string;
          dispatched_at: string | null;
          dispatched_by: string | null;
          notified_at: string | null;
          decided_at: string | null;
        };
        Insert: {
          run_date: string;
          band: string;
          status?: string;
          dispatched_at?: string | null;
          dispatched_by?: string | null;
          notified_at?: string | null;
          decided_at?: string | null;
        };
        Update: {
          run_date?: string;
          band?: string;
          status?: string;
          dispatched_at?: string | null;
          dispatched_by?: string | null;
          notified_at?: string | null;
          decided_at?: string | null;
        };
        Relationships: [];
      };
      routine_memberships: {
        Row: {
          id: string;
          customer_id: string;
          status: string;
          cadence: string;
          pickup_day: string;
          pickup_window: string;
          address_id: string | null;
          next_pickup_date: string | null;
          paused_until: string | null;
          consecutive_skips: number;
          template: Json;
          square_customer_id: string | null;
          square_card_id: string | null;
          terms_version: string;
          terms_accepted_at: string;
          enrolled_order_id: string | null;
          cancelled_at: string | null;
          cancel_reason: string | null;
          bag_delivered_at: string | null;
          bag_delivered_by: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          customer_id: string;
          status?: string;
          cadence: string;
          pickup_day: string;
          pickup_window: string;
          address_id?: string | null;
          next_pickup_date?: string | null;
          paused_until?: string | null;
          consecutive_skips?: number;
          template?: Json;
          square_customer_id?: string | null;
          square_card_id?: string | null;
          terms_version: string;
          terms_accepted_at: string;
          enrolled_order_id?: string | null;
          cancelled_at?: string | null;
          cancel_reason?: string | null;
          bag_delivered_at?: string | null;
          bag_delivered_by?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          customer_id?: string;
          status?: string;
          cadence?: string;
          pickup_day?: string;
          pickup_window?: string;
          address_id?: string | null;
          next_pickup_date?: string | null;
          paused_until?: string | null;
          consecutive_skips?: number;
          template?: Json;
          square_customer_id?: string | null;
          square_card_id?: string | null;
          terms_version?: string;
          terms_accepted_at?: string;
          enrolled_order_id?: string | null;
          cancelled_at?: string | null;
          cancel_reason?: string | null;
          bag_delivered_at?: string | null;
          bag_delivered_by?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'routine_memberships_customer_id_fkey';
            columns: ['customer_id'];
            isOneToOne: false;
            referencedRelation: 'customers';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'routine_memberships_address_id_fkey';
            columns: ['address_id'];
            isOneToOne: false;
            referencedRelation: 'addresses';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'routine_memberships_enrolled_order_id_fkey';
            columns: ['enrolled_order_id'];
            isOneToOne: false;
            referencedRelation: 'orders';
            referencedColumns: ['id'];
          },
        ];
      };
      sign_in_codes: {
        Row: {
          id: string;
          customer_id: string;
          purpose: string;
          code_hash: string;
          phone: string;
          attempts: number;
          expires_at: string;
          used_at: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          customer_id: string;
          purpose: string;
          code_hash: string;
          phone: string;
          attempts?: number;
          expires_at: string;
          used_at?: string | null;
          created_at?: string;
        };
        Update: {
          id?: string;
          customer_id?: string;
          purpose?: string;
          code_hash?: string;
          phone?: string;
          attempts?: number;
          expires_at?: string;
          used_at?: string | null;
          created_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'sign_in_codes_customer_id_fkey';
            columns: ['customer_id'];
            isOneToOne: false;
            referencedRelation: 'customers';
            referencedColumns: ['id'];
          },
        ];
      };
      referral_codes: {
        Row: {
          customer_id: string;
          code: string;
          created_at: string;
        };
        Insert: {
          customer_id: string;
          code: string;
          created_at?: string;
        };
        Update: {
          customer_id?: string;
          code?: string;
          created_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'referral_codes_customer_id_fkey';
            columns: ['customer_id'];
            isOneToOne: false;
            referencedRelation: 'customers';
            referencedColumns: ['id'];
          },
        ];
      };
      referrals: {
        Row: {
          id: string;
          referrer_customer_id: string;
          referred_customer_id: string;
          referred_order_id: string | null;
          code: string;
          status: string;
          source: string;
          created_at: string;
          rewarded_at: string | null;
        };
        Insert: {
          id?: string;
          referrer_customer_id: string;
          referred_customer_id: string;
          referred_order_id?: string | null;
          code: string;
          status?: string;
          source?: string;
          created_at?: string;
          rewarded_at?: string | null;
        };
        Update: {
          id?: string;
          referrer_customer_id?: string;
          referred_customer_id?: string;
          referred_order_id?: string | null;
          code?: string;
          status?: string;
          source?: string;
          created_at?: string;
          rewarded_at?: string | null;
        };
        Relationships: [];
      };
      customer_credits: {
        Row: {
          id: string;
          customer_id: string;
          amount: number;
          reason: string;
          order_id: string | null;
          referral_id: string | null;
          note: string | null;
          created_by: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          customer_id: string;
          amount: number;
          reason: string;
          order_id?: string | null;
          referral_id?: string | null;
          note?: string | null;
          created_by?: string | null;
          created_at?: string;
        };
        Update: {
          id?: string;
          customer_id?: string;
          amount?: number;
          reason?: string;
          order_id?: string | null;
          referral_id?: string | null;
          note?: string | null;
          created_by?: string | null;
          created_at?: string;
        };
        Relationships: [];
      };
      territories: {
        Row: {
          id: string;
          name: string;
          zone_id: string;
          created_at: string;
        };
        Insert: {
          id: string;
          name: string;
          zone_id: string;
          created_at?: string;
        };
        Update: {
          id?: string;
          name?: string;
          zone_id?: string;
          created_at?: string;
        };
        Relationships: [];
      };
      territory_zips: {
        Row: {
          zip: string;
          territory_id: string;
        };
        Insert: {
          zip: string;
          territory_id: string;
        };
        Update: {
          zip?: string;
          territory_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'territory_zips_territory_id_fkey';
            columns: ['territory_id'];
            isOneToOne: false;
            referencedRelation: 'territories';
            referencedColumns: ['id'];
          },
        ];
      };
      founding_members: {
        Row: {
          id: string;
          territory_id: string;
          number: number;
          customer_id: string;
          membership_id: string | null;
          locked_weekly_percent: number;
          locked_biweekly_percent: number;
          granted_at: string;
          ended_at: string | null;
        };
        Insert: {
          id?: string;
          territory_id: string;
          number: number;
          customer_id: string;
          membership_id?: string | null;
          locked_weekly_percent: number;
          locked_biweekly_percent: number;
          granted_at?: string;
          ended_at?: string | null;
        };
        Update: {
          id?: string;
          territory_id?: string;
          number?: number;
          customer_id?: string;
          membership_id?: string | null;
          locked_weekly_percent?: number;
          locked_biweekly_percent?: number;
          granted_at?: string;
          ended_at?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: 'founding_members_territory_id_fkey';
            columns: ['territory_id'];
            isOneToOne: false;
            referencedRelation: 'territories';
            referencedColumns: ['id'];
          },
        ];
      };
      zip_tier_steps: {
        Row: {
          id: string;
          zip: string;
          action: string;
          from_minimum: number | null;
          to_minimum: number | null;
          orders_counted: number | null;
          approved_by: string | null;
          approved_at: string;
        };
        Insert: {
          id?: string;
          zip: string;
          action: string;
          from_minimum?: number | null;
          to_minimum?: number | null;
          orders_counted?: number | null;
          approved_by?: string | null;
          approved_at?: string;
        };
        Update: {
          id?: string;
          zip?: string;
          action?: string;
          from_minimum?: number | null;
          to_minimum?: number | null;
          orders_counted?: number | null;
          approved_by?: string | null;
          approved_at?: string;
        };
        Relationships: [];
      };
      match_ready_checks: {
        Row: {
          id: string;
          order_id: string;
          item: number;
          note: string | null;
          done_by: string | null;
          done_at: string;
        };
        Insert: {
          id?: string;
          order_id: string;
          item: number;
          note?: string | null;
          done_by?: string | null;
          done_at?: string;
        };
        Update: {
          id?: string;
          order_id?: string;
          item?: number;
          note?: string | null;
          done_by?: string | null;
          done_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'match_ready_checks_order_id_fkey';
            columns: ['order_id'];
            isOneToOne: false;
            referencedRelation: 'orders';
            referencedColumns: ['id'];
          },
        ];
      };
      reps: {
        Row: {
          code: string;
          territory_id: string;
          rep_name: string;
          kind: string;
          active: boolean;
          created_by: string | null;
          created_at: string;
          deactivated_at: string | null;
          login_customer_id: string | null;
          login_linked_at: string | null;
        };
        Insert: {
          code: string;
          territory_id: string;
          rep_name: string;
          kind?: string;
          active?: boolean;
          created_by?: string | null;
          created_at?: string;
          deactivated_at?: string | null;
          login_customer_id?: string | null;
          login_linked_at?: string | null;
        };
        Update: {
          code?: string;
          territory_id?: string;
          rep_name?: string;
          kind?: string;
          active?: boolean;
          created_by?: string | null;
          created_at?: string;
          deactivated_at?: string | null;
          login_customer_id?: string | null;
          login_linked_at?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: 'reps_login_customer_id_fkey';
            columns: ['login_customer_id'];
            isOneToOne: false;
            referencedRelation: 'customers';
            referencedColumns: ['id'];
          },
        ];
      };
      marketing_events: {
        Row: {
          id: string;
          source: string;
          channel: string;
          event: string;
          visitor_id: string;
          created_at: string;
        };
        Insert: {
          id?: string;
          source: string;
          channel: string;
          event: string;
          visitor_id: string;
          created_at?: string;
        };
        Update: {
          id?: string;
          source?: string;
          channel?: string;
          event?: string;
          visitor_id?: string;
          created_at?: string;
        };
        Relationships: [];
      };
      message_sends: {
        Row: {
          id: string;
          message_key: string;
          variant: string;
          customer_id: string | null;
          order_id: string | null;
          channel: string | null;
          target_url: string | null;
          sent_at: string;
          tapped_at: string | null;
          tap_count: number;
          booked_order_id: string | null;
          booked_at: string | null;
        };
        Insert: {
          id?: string;
          message_key: string;
          variant: string;
          customer_id?: string | null;
          order_id?: string | null;
          channel?: string | null;
          target_url?: string | null;
          sent_at?: string;
          tapped_at?: string | null;
          tap_count?: number;
          booked_order_id?: string | null;
          booked_at?: string | null;
        };
        Update: {
          id?: string;
          message_key?: string;
          variant?: string;
          customer_id?: string | null;
          order_id?: string | null;
          channel?: string | null;
          target_url?: string | null;
          sent_at?: string;
          tapped_at?: string | null;
          tap_count?: number;
          booked_order_id?: string | null;
          booked_at?: string | null;
        };
        Relationships: [];
      };
      rep_conversions: {
        Row: {
          id: string;
          customer_id: string;
          order_id: string;
          rep_code: string;
          rep_kind: string;
          territory_id: string | null;
          captured_at: string;
          refunded_at: string | null;
          charged_back_at: string | null;
        };
        Insert: {
          id?: string;
          customer_id: string;
          order_id: string;
          rep_code: string;
          rep_kind: string;
          territory_id?: string | null;
          captured_at?: string;
          refunded_at?: string | null;
          charged_back_at?: string | null;
        };
        Update: {
          id?: string;
          customer_id?: string;
          order_id?: string;
          rep_code?: string;
          rep_kind?: string;
          territory_id?: string | null;
          captured_at?: string;
          refunded_at?: string | null;
          charged_back_at?: string | null;
        };
        Relationships: [];
      };
      rep_write_offs: {
        Row: {
          id: string;
          rep_code: string;
          week: string;
          amount: number;
          note: string | null;
          written_off_by: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          rep_code: string;
          week: string;
          amount: number;
          note?: string | null;
          written_off_by?: string | null;
          created_at?: string;
        };
        Update: {
          id?: string;
          rep_code?: string;
          week?: string;
          amount?: number;
          note?: string | null;
          written_off_by?: string | null;
          created_at?: string;
        };
        Relationships: [];
      };
      waitlist: {
        Row: {
          id: string;
          full_name: string | null;
          email: string | null;
          phone: string | null;
          street: string | null;
          city: string | null;
          zip: string;
          miles: number | null;
          source: string;
          reason: string;
          sms_consent: boolean;
          notified_at: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          full_name?: string | null;
          email?: string | null;
          phone?: string | null;
          street?: string | null;
          city?: string | null;
          zip: string;
          miles?: number | null;
          source?: string;
          reason?: string;
          sms_consent?: boolean;
          notified_at?: string | null;
          created_at?: string;
        };
        Update: {
          id?: string;
          full_name?: string | null;
          email?: string | null;
          phone?: string | null;
          street?: string | null;
          city?: string | null;
          zip?: string;
          miles?: number | null;
          source?: string;
          reason?: string;
          sms_consent?: boolean;
          notified_at?: string | null;
          created_at?: string;
        };
        Relationships: [];
      };
      zone_resolution_log: {
        Row: {
          zip: string;
          miles: number | null;
          zone_id: string;
          band: string | null;
          first_seen_at: string;
          last_seen_at: string;
        };
        Insert: {
          zip: string;
          miles?: number | null;
          zone_id: string;
          band?: string | null;
          first_seen_at?: string;
          last_seen_at?: string;
        };
        Update: {
          zip?: string;
          miles?: number | null;
          zone_id?: string;
          band?: string | null;
          first_seen_at?: string;
          last_seen_at?: string;
        };
        Relationships: [];
      };
      order_payments: {
        Row: {
          id: string;
          order_id: string;
          square_payment_id: string | null;
          kind: string;
          amount: number;
          status: string;
          note: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          order_id: string;
          square_payment_id?: string | null;
          kind: string;
          amount: number;
          status: string;
          note?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          order_id?: string;
          square_payment_id?: string | null;
          kind?: string;
          amount?: number;
          status?: string;
          note?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'order_payments_order_id_fkey';
            columns: ['order_id'];
            isOneToOne: false;
            referencedRelation: 'orders';
            referencedColumns: ['id'];
          },
        ];
      };
      orders: {
        Row: {
          id: string;
          order_number: string;
          customer_id: string;
          address_id: string | null;
          status: string;
          order_type: string;
          pickup_date: string;
          pickup_window: string;
          delivery_date: string | null;
          delivery_window: string | null;
          weight_lbs: number | null;
          subtotal: number;
          express_tier: string;
          promo_code: string | null;
          discount_amount: number;
          total: number;
          payment_id: string | null;
          payment_status: string;
          notes: string | null;
          created_at: string;
          updated_at: string;
          express_surcharge: number;
          express_auto_refunded: boolean;
          express_refund_amount: number | null;
          express_refund_reason: string | null;
          square_customer_id: string | null;
          square_card_id: string | null;
          refunded_amount: number;
          assigned_driver_id: string | null;
          environmental_fee: number | null;
          sales_tax: number | null;
          idempotency_key: string | null;
          hold_payment_id: string | null;
          hold_amount: number | null;
          hold_expires_at: string | null;
          hold_status: string;
          amount_due: number;
          payment_terms_accepted_at: string | null;
          payment_terms_version: string | null;
          payment_needed_since: string | null;
          payment_reminder_stage: number;
          zone_id: string | null;
          distance_miles: number | null;
          extended_reach_band: string | null;
          extended_reach_fee: number;
          frequency: string;
          routine_membership_id: string | null;
          late_cancel_fee: number | null;
          late_cancel_status: string | null;
          late_cancel_at: string | null;
          late_cancel_reason: string | null;
          referral_code: string | null;
          referral_discount: number;
          intro_discount: number;
          prospect_id: string | null;
          credit_applied: number;
          match_ready_intake_exempt: boolean;
          match_ready_override_reason: string | null;
          match_ready_override_by: string | null;
          match_ready_override_at: string | null;
          plant_ticket_number: string | null;
          plant_piece_count: number | null;
          handover_in_person: boolean;
          total_approval: string | null;
          total_approval_requested_at: string | null;
          order_two_discount: number;
          rep_code: string | null;
          marketing_source: string | null;
          marketing_channel: string | null;
        };
        Insert: {
          id?: string;
          order_number: string;
          customer_id: string;
          address_id?: string | null;
          status?: string;
          order_type?: string;
          pickup_date: string;
          pickup_window: string;
          delivery_date?: string | null;
          delivery_window?: string | null;
          weight_lbs?: number | null;
          subtotal?: number;
          express_tier?: string;
          promo_code?: string | null;
          discount_amount?: number;
          total?: number;
          payment_id?: string | null;
          payment_status?: string;
          notes?: string | null;
          created_at?: string;
          updated_at?: string;
          express_surcharge?: number;
          express_auto_refunded?: boolean;
          express_refund_amount?: number | null;
          express_refund_reason?: string | null;
          square_customer_id?: string | null;
          square_card_id?: string | null;
          refunded_amount?: number;
          assigned_driver_id?: string | null;
          environmental_fee?: number | null;
          sales_tax?: number | null;
          idempotency_key?: string | null;
          hold_payment_id?: string | null;
          hold_amount?: number | null;
          hold_expires_at?: string | null;
          hold_status?: string;
          amount_due?: number;
          payment_terms_accepted_at?: string | null;
          payment_terms_version?: string | null;
          payment_needed_since?: string | null;
          payment_reminder_stage?: number;
          zone_id?: string | null;
          distance_miles?: number | null;
          extended_reach_band?: string | null;
          extended_reach_fee?: number;
          frequency?: string;
          routine_membership_id?: string | null;
          late_cancel_fee?: number | null;
          late_cancel_status?: string | null;
          late_cancel_at?: string | null;
          late_cancel_reason?: string | null;
          referral_code?: string | null;
          referral_discount?: number;
          intro_discount?: number;
          prospect_id?: string | null;
          credit_applied?: number;
          match_ready_intake_exempt?: boolean;
          match_ready_override_reason?: string | null;
          match_ready_override_by?: string | null;
          match_ready_override_at?: string | null;
          plant_ticket_number?: string | null;
          plant_piece_count?: number | null;
          handover_in_person?: boolean;
          total_approval?: string | null;
          total_approval_requested_at?: string | null;
          order_two_discount?: number;
          rep_code?: string | null;
          marketing_source?: string | null;
          marketing_channel?: string | null;
        };
        Update: {
          id?: string;
          order_number?: string;
          customer_id?: string;
          address_id?: string | null;
          status?: string;
          order_type?: string;
          pickup_date?: string;
          pickup_window?: string;
          delivery_date?: string | null;
          delivery_window?: string | null;
          weight_lbs?: number | null;
          subtotal?: number;
          express_tier?: string;
          promo_code?: string | null;
          discount_amount?: number;
          total?: number;
          payment_id?: string | null;
          payment_status?: string;
          notes?: string | null;
          created_at?: string;
          updated_at?: string;
          express_surcharge?: number;
          express_auto_refunded?: boolean;
          express_refund_amount?: number | null;
          express_refund_reason?: string | null;
          square_customer_id?: string | null;
          square_card_id?: string | null;
          refunded_amount?: number;
          assigned_driver_id?: string | null;
          environmental_fee?: number | null;
          sales_tax?: number | null;
          idempotency_key?: string | null;
          hold_payment_id?: string | null;
          hold_amount?: number | null;
          hold_expires_at?: string | null;
          hold_status?: string;
          amount_due?: number;
          payment_terms_accepted_at?: string | null;
          payment_terms_version?: string | null;
          payment_needed_since?: string | null;
          payment_reminder_stage?: number;
          zone_id?: string | null;
          distance_miles?: number | null;
          extended_reach_band?: string | null;
          extended_reach_fee?: number;
          frequency?: string;
          routine_membership_id?: string | null;
          late_cancel_fee?: number | null;
          late_cancel_status?: string | null;
          late_cancel_at?: string | null;
          late_cancel_reason?: string | null;
          referral_code?: string | null;
          referral_discount?: number;
          intro_discount?: number;
          prospect_id?: string | null;
          credit_applied?: number;
          match_ready_intake_exempt?: boolean;
          match_ready_override_reason?: string | null;
          match_ready_override_by?: string | null;
          match_ready_override_at?: string | null;
          plant_ticket_number?: string | null;
          plant_piece_count?: number | null;
          handover_in_person?: boolean;
          total_approval?: string | null;
          total_approval_requested_at?: string | null;
          order_two_discount?: number;
          rep_code?: string | null;
          marketing_source?: string | null;
          marketing_channel?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: 'orders_address_id_fkey';
            columns: ['address_id'];
            isOneToOne: false;
            referencedRelation: 'addresses';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'orders_assigned_driver_id_fkey';
            columns: ['assigned_driver_id'];
            isOneToOne: false;
            referencedRelation: 'customers';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'orders_customer_id_fkey';
            columns: ['customer_id'];
            isOneToOne: false;
            referencedRelation: 'customers';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'orders_routine_membership_id_fkey';
            columns: ['routine_membership_id'];
            isOneToOne: false;
            referencedRelation: 'routine_memberships';
            referencedColumns: ['id'];
          },
        ];
      };
      promo_codes: {
        Row: {
          id: string;
          code: string;
          discount_type: string;
          discount_value: number;
          max_uses: number | null;
          current_uses: number;
          valid_from: string;
          valid_until: string | null;
          is_active: boolean;
        };
        Insert: {
          id?: string;
          code: string;
          discount_type?: string;
          discount_value: number;
          max_uses?: number | null;
          current_uses?: number;
          valid_from?: string;
          valid_until?: string | null;
          is_active?: boolean;
        };
        Update: {
          id?: string;
          code?: string;
          discount_type?: string;
          discount_value?: number;
          max_uses?: number | null;
          current_uses?: number;
          valid_from?: string;
          valid_until?: string | null;
          is_active?: boolean;
        };
        Relationships: [];
      };
      staff: {
        Row: {
          id: string;
          name: string;
          role: string;
          email: string;
          phone: string | null;
          is_active: boolean;
        };
        Insert: {
          id?: string;
          name: string;
          role: string;
          email: string;
          phone?: string | null;
          is_active?: boolean;
        };
        Update: {
          id?: string;
          name?: string;
          role?: string;
          email?: string;
          phone?: string | null;
          is_active?: boolean;
        };
        Relationships: [];
      };
      time_slots: {
        Row: {
          id: string;
          date: string;
          window: string;
          capacity: number;
          booked_count: number;
          is_available: boolean;
          zone_id: string | null;
        };
        Insert: {
          id?: string;
          date: string;
          window: string;
          capacity?: number;
          booked_count?: number;
          is_available?: boolean;
          zone_id?: string | null;
        };
        Update: {
          id?: string;
          date?: string;
          window?: string;
          capacity?: number;
          booked_count?: number;
          is_available?: boolean;
          zone_id?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: 'time_slots_zone_id_fkey';
            columns: ['zone_id'];
            isOneToOne: false;
            referencedRelation: 'zones';
            referencedColumns: ['id'];
          },
        ];
      };
      zones: {
        Row: {
          id: string;
          name: string;
          service_days: string[];
          is_active: boolean;
          created_at: string;
        };
        Insert: {
          id?: string;
          name: string;
          service_days?: string[];
          is_active?: boolean;
          created_at?: string;
        };
        Update: {
          id?: string;
          name?: string;
          service_days?: string[];
          is_active?: boolean;
          created_at?: string;
        };
        Relationships: [];
      };
    };
    Views: {
      material_stock: {
        Row: { associate_id: string; material_id: string; given: number; handed_out: number; returned: number };
        Relationships: [];
      };
    };
    Functions: {
      anonymize_old_sales_records: { Args: { p_now?: string; p_limit?: number }; Returns: Json };
      anonymize_prospect: { Args: { p_prospect_id: string; p_request_id?: string | null; p_customer_ok?: boolean }; Returns: Json };
      export_prospect_data: { Args: { p_prospect_id: string; p_customer_ok?: boolean }; Returns: Json };
      anonymize_customer: { Args: { p_customer_id: string; p_request_id?: string | null }; Returns: Json };
      create_booking: { Args: { p: Json }; Returns: Json };
      export_customer_data: { Args: { p_customer_id: string }; Returns: Json };
      merge_prospects: { Args: { p_keep: string; p_remove: string; p_by: string | null; p_by_email: string | null; p_ip: string | null; p_wording_version: string }; Returns: Json };
      mission_control_summary: { Args: { p_today: string }; Returns: Json };
      normalize_phone_e164: { Args: { raw: string }; Returns: string };
      order_financial_summary: { Args: { p_from: string; p_to: string }; Returns: Json };
      reserve_promo_use: { Args: { p_code: string }; Returns: boolean };
      claim_founding_number: {
        Args: { p_territory: string; p_customer: string; p_membership: string | null; p_weekly: number; p_biweekly: number };
        Returns: number | null;
      };
    };
    Enums: { [_ in never]: never };
    CompositeTypes: { [_ in never]: never };
  };
};

type PublicSchema = Database['public'];
export type TablesInsert<T extends keyof PublicSchema['Tables']> = PublicSchema['Tables'][T]['Insert'];
export type TablesUpdate<T extends keyof PublicSchema['Tables']> = PublicSchema['Tables'][T]['Update'];
