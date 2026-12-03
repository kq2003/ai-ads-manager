export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalSupabase: {
    PostgrestVersion: "17.1"
  }
  public: {
    Tables: {
      ad_variants: {
        Row: {
          ad_id: string
          created_at: string
          cta: string
          error: string | null
          feedback: string | null
          headline: string
          id: string
          image_path: string | null
          model: string | null
          parent_variant_id: string | null
          prompt: string | null
          scene_path: string | null
          status: string
          text_mode: string
          updated_at: string
          version: number
        }
        ComputedFields: never
        Insert: {
          ad_id: string
          created_at?: string
          cta: string
          error?: string | null
          feedback?: string | null
          headline: string
          id?: string
          image_path?: string | null
          model?: string | null
          parent_variant_id?: string | null
          prompt?: string | null
          scene_path?: string | null
          status?: string
          text_mode?: string
          updated_at?: string
          version: number
        }
        Update: {
          ad_id?: string
          created_at?: string
          cta?: string
          error?: string | null
          feedback?: string | null
          headline?: string
          id?: string
          image_path?: string | null
          model?: string | null
          parent_variant_id?: string | null
          prompt?: string | null
          scene_path?: string | null
          status?: string
          text_mode?: string
          updated_at?: string
          version?: number
        }
        Relationships: [
          {
            foreignKeyName: "ad_variants_ad_id_fkey"
            columns: ["ad_id"]
            isOneToOne: false
            referencedRelation: "ads"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "ad_variants_parent_variant_id_fkey"
            columns: ["parent_variant_id"]
            isOneToOne: false
            referencedRelation: "ad_variants"
            referencedColumns: ["id"]
          },
        ]
      }
      ads: {
        Row: {
          angle: string
          campaign_id: string
          created_at: string
          cta: string
          generating_since: string | null
          headline: string
          id: string
          position: number
          product_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          angle: string
          campaign_id: string
          created_at?: string
          cta: string
          generating_since?: string | null
          headline: string
          id?: string
          position: number
          product_id: string
          updated_at?: string
        }
        Update: {
          angle?: string
          campaign_id?: string
          created_at?: string
          cta?: string
          generating_since?: string | null
          headline?: string
          id?: string
          position?: number
          product_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "ads_campaign_id_fkey"
            columns: ["campaign_id"]
            isOneToOne: false
            referencedRelation: "campaigns"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "ads_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
        ]
      }
      assets: {
        Row: {
          brand_id: string
          created_at: string
          id: string
          kind: string
          mime_type: string | null
          source_url: string | null
          storage_path: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          brand_id: string
          created_at?: string
          id?: string
          kind: string
          mime_type?: string | null
          source_url?: string | null
          storage_path: string
          updated_at?: string
        }
        Update: {
          brand_id?: string
          created_at?: string
          id?: string
          kind?: string
          mime_type?: string | null
          source_url?: string | null
          storage_path?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "assets_brand_id_fkey"
            columns: ["brand_id"]
            isOneToOne: false
            referencedRelation: "brands"
            referencedColumns: ["id"]
          },
        ]
      }
      brands: {
        Row: {
          audience: string | null
          branding_raw: Json | null
          colors: NonNullable<Json>
          created_at: string
          fonts: NonNullable<Json>
          id: string
          logo_asset_id: string | null
          name: string | null
          research_status: string
          researching_since: string | null
          store_url: string
          updated_at: string
          value_prop: string | null
          voice: string | null
        }
        ComputedFields: never
        Insert: {
          audience?: string | null
          branding_raw?: Json | null
          colors?: NonNullable<Json>
          created_at?: string
          fonts?: NonNullable<Json>
          id?: string
          logo_asset_id?: string | null
          name?: string | null
          research_status?: string
          researching_since?: string | null
          store_url: string
          updated_at?: string
          value_prop?: string | null
          voice?: string | null
        }
        Update: {
          audience?: string | null
          branding_raw?: Json | null
          colors?: NonNullable<Json>
          created_at?: string
          fonts?: NonNullable<Json>
          id?: string
          logo_asset_id?: string | null
          name?: string | null
          research_status?: string
          researching_since?: string | null
          store_url?: string
          updated_at?: string
          value_prop?: string | null
          voice?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "brands_logo_asset_id_fkey"
            columns: ["logo_asset_id"]
            isOneToOne: false
            referencedRelation: "assets"
            referencedColumns: ["id"]
          },
        ]
      }
      campaign_products: {
        Row: {
          campaign_id: string
          created_at: string
          product_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          campaign_id: string
          created_at?: string
          product_id: string
          updated_at?: string
        }
        Update: {
          campaign_id?: string
          created_at?: string
          product_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "campaign_products_campaign_id_fkey"
            columns: ["campaign_id"]
            isOneToOne: false
            referencedRelation: "campaigns"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "campaign_products_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
        ]
      }
      campaigns: {
        Row: {
          brand_id: string
          created_at: string
          cta: string
          generating_since: string | null
          goal: string | null
          guide_asset_id: string | null
          guide_strength: string | null
          id: string
          name: string
          offer: string | null
          session_id: string
          style_template: string
          tool_call_id: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          brand_id: string
          created_at?: string
          cta?: string
          generating_since?: string | null
          goal?: string | null
          guide_asset_id?: string | null
          guide_strength?: string | null
          id?: string
          name: string
          offer?: string | null
          session_id: string
          style_template?: string
          tool_call_id?: string | null
          updated_at?: string
        }
        Update: {
          brand_id?: string
          created_at?: string
          cta?: string
          generating_since?: string | null
          goal?: string | null
          guide_asset_id?: string | null
          guide_strength?: string | null
          id?: string
          name?: string
          offer?: string | null
          session_id?: string
          style_template?: string
          tool_call_id?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "campaigns_brand_id_fkey"
            columns: ["brand_id"]
            isOneToOne: false
            referencedRelation: "brands"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "campaigns_guide_asset_id_fkey"
            columns: ["guide_asset_id"]
            isOneToOne: false
            referencedRelation: "assets"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "campaigns_session_brand_fkey"
            columns: ["session_id", "brand_id"]
            isOneToOne: false
            referencedRelation: "sessions"
            referencedColumns: ["id", "brand_id"]
          },
        ]
      }
      chat_messages: {
        Row: {
          created_at: string
          id: string
          message: NonNullable<Json>
          session_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id: string
          message: NonNullable<Json>
          session_id: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          id?: string
          message?: NonNullable<Json>
          session_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "chat_messages_session_id_fkey"
            columns: ["session_id"]
            isOneToOne: false
            referencedRelation: "sessions"
            referencedColumns: ["id"]
          },
        ]
      }
      products: {
        Row: {
          available: boolean
          brand_id: string
          compare_at_price: number | null
          created_at: string
          currency: string | null
          description: string | null
          external_id: string
          id: string
          image_urls: NonNullable<Json>
          price: number | null
          source: string
          synced_at: string
          title: string
          updated_at: string
          url: string | null
        }
        ComputedFields: never
        Insert: {
          available?: boolean
          brand_id: string
          compare_at_price?: number | null
          created_at?: string
          currency?: string | null
          description?: string | null
          external_id: string
          id?: string
          image_urls?: NonNullable<Json>
          price?: number | null
          source: string
          synced_at?: string
          title: string
          updated_at?: string
          url?: string | null
        }
        Update: {
          available?: boolean
          brand_id?: string
          compare_at_price?: number | null
          created_at?: string
          currency?: string | null
          description?: string | null
          external_id?: string
          id?: string
          image_urls?: NonNullable<Json>
          price?: number | null
          source?: string
          synced_at?: string
          title?: string
          updated_at?: string
          url?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "products_brand_id_fkey"
            columns: ["brand_id"]
            isOneToOne: false
            referencedRelation: "brands"
            referencedColumns: ["id"]
          },
        ]
      }
      sessions: {
        Row: {
          brand_id: string
          created_at: string
          id: string
          title: string | null
          title_set_by: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          brand_id: string
          created_at?: string
          id?: string
          title?: string | null
          title_set_by?: string | null
          updated_at?: string
        }
        Update: {
          brand_id?: string
          created_at?: string
          id?: string
          title?: string | null
          title_set_by?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "sessions_brand_id_fkey"
            columns: ["brand_id"]
            isOneToOne: false
            referencedRelation: "brands"
            referencedColumns: ["id"]
          },
        ]
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      approve_variant: { Args: { p_variant_id: string }; Returns: undefined }
      insert_ads_with_variants: { Args: { p_rows: Json }; Returns: Json }
    }
    Enums: {
      [_ in never]: never
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
}

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] &
        DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] &
        DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R
      }
      ? R
      : never
    : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I
      }
      ? I
      : never
    : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U
      }
      ? U
      : never
    : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never) = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  public: {
    Enums: {},
  },
} as const
