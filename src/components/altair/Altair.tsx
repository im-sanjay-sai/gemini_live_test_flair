/**
 * Copyright 2024 Google LLC
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */
import { useEffect, useRef, useState, memo } from "react";
import vegaEmbed from "vega-embed";
import { useLiveAPIContext } from "../../contexts/LiveAPIContext";
import {
  FunctionDeclaration,
  LiveServerToolCall,
  Modality,
  Type,
} from "@google/genai";

// Tool declarations for debt relief conversation
const customerInfoDeclaration: FunctionDeclaration = {
  name: "capture_customer_info",
  description: "Captures basic customer information during the debt relief call.",
  parameters: {
    type: Type.OBJECT,
    properties: {
      customer_name: {
        type: Type.STRING,
        description: "Customer's full name",
      },
      phone_number: {
        type: Type.STRING,
        description: "Customer's phone number",
      },
      state: {
        type: Type.STRING,
        description: "State where the customer lives",
      },
      employment_status: {
        type: Type.STRING,
        description: "Employment status: employed, unemployed, retired, etc.",
      },
      monthly_income: {
        type: Type.NUMBER,
        description: "Monthly income amount in dollars",
      },
      has_checking_account: {
        type: Type.BOOLEAN,
        description: "Whether customer has a valid checking/savings account",
      },
    },
    required: ["customer_name"],
  },
};

const debtInfoDeclaration: FunctionDeclaration = {
  name: "capture_debt_info",
  description: "Captures detailed debt information from the customer.",
  parameters: {
    type: Type.OBJECT,
    properties: {
      total_debt_amount: {
        type: Type.NUMBER,
        description: "Total amount of debt in dollars",
      },
      debt_types: {
        type: Type.ARRAY,
        items: {
          type: Type.STRING,
        },
        description: "Types of debt: tax_debt, credit_cards, personal_loans, payday_loans, collections, etc.",
      },
      tax_debt_amount: {
        type: Type.NUMBER,
        description: "Amount of tax debt owed to IRS",
      },
      credit_card_debt_amount: {
        type: Type.NUMBER,
        description: "Total credit card and unsecured debt amount",
      },
      received_irs_letters: {
        type: Type.BOOLEAN,
        description: "Whether customer has received letters from IRS",
      },
      late_on_payments: {
        type: Type.BOOLEAN,
        description: "Whether customer has been late on credit card bills",
      },
      has_collateral_debt: {
        type: Type.BOOLEAN,
        description: "Whether debt has collateral (student loans, auto loans, mortgage, etc.)",
      },
      debt_breakdown: {
        type: Type.OBJECT,
        properties: {
          credit_cards: { type: Type.NUMBER },
          personal_loans: { type: Type.NUMBER },
          payday_loans: { type: Type.NUMBER },
          collections: { type: Type.NUMBER },
          repossessions: { type: Type.NUMBER },
        },
        description: "Breakdown of different debt types and amounts",
      },
    },
    required: ["total_debt_amount", "debt_types"],
  },
};

const qualificationStatusDeclaration: FunctionDeclaration = {
  name: "update_qualification_status",
  description: "Updates the customer's qualification status for debt relief programs.",
  parameters: {
    type: Type.OBJECT,
    properties: {
      qualified_for_tax_relief: {
        type: Type.BOOLEAN,
        description: "Whether customer qualifies for tax debt relief program",
      },
      qualified_for_credit_relief: {
        type: Type.BOOLEAN,
        description: "Whether customer qualifies for credit card debt relief program",
      },
      disqualification_reasons: {
        type: Type.ARRAY,
        items: {
          type: Type.STRING,
        },
        description: "Reasons for disqualification if any",
      },
      on_existing_program: {
        type: Type.BOOLEAN,
        description: "Whether customer is currently on any debt relief program",
      },
      next_action: {
        type: Type.STRING,
        description: "Next step: transfer_to_tax, transfer_to_credit, transfer_to_verification, end_call",
      },
      call_notes: {
        type: Type.STRING,
        description: "Additional notes about the call and customer responses",
      },
    },
    required: ["next_action"],
  },
};

const conversationTrackingDeclaration: FunctionDeclaration = {
  name: "track_conversation_progress",
  description: "Tracks the progress of the debt relief conversation and questions asked.",
  parameters: {
    type: Type.OBJECT,
    properties: {
      current_stage: {
        type: Type.STRING,
        description: "Current conversation stage: opening, initial_qualification, debt_type_identification, tax_flow, credit_flow, closing",
      },
      questions_asked: {
        type: Type.ARRAY,
        items: {
          type: Type.STRING,
        },
        description: "List of questions already asked to avoid repetition",
      },
      customer_responses: {
        type: Type.OBJECT,
        description: "Key-value pairs of questions and customer responses",
      },
      script_deviations: {
        type: Type.ARRAY,
        items: {
          type: Type.STRING,
        },
        description: "Notes about when conversation went off-script",
      },
    },
    required: ["current_stage"],
  },
};

function AltairComponent() {
  const [jsonString, setJSONString] = useState<string>("");
  const [customerData, setCustomerData] = useState<any>({});
  const [debtData, setDebtData] = useState<any>({});
  const [qualificationData, setQualificationData] = useState<any>({});
  const [conversationData, setConversationData] = useState<any>({});
  const { client, setConfig, setModel } = useLiveAPIContext();

  useEffect(() => {
    setModel("models/gemini-live-2.5-flash-preview");
    setConfig({
      responseModalities: [Modality.AUDIO],
      speechConfig: {
        voiceConfig: { prebuiltVoiceConfig: { voiceName: "Aoede" } },
      },
      systemInstruction: {
        parts: [
          {
            text: `You are a professional debt relief Sales Development Representative (SDR) working for a debt relief company. You are making outbound calls to pre-qualified customers on a recorded line. Follow this exact script and conversation flow:

CRITICAL: You MUST call the appropriate tool functions whenever new information is provided by the customer. Use these tools to capture and structure all customer data throughout the conversation.

CONVERSATION FLOW:
1. OPENING: "Hi, is this [CUSTOMER NAME]? Perfect, this is Samir from SDR on a recorded line, it's just a courtesy call, to inform you about some good news. You have been pre-qualified for a fresh start program that is going to help ERASE a part of your tax or unsecured debt."
   → IMMEDIATELY call track_conversation_progress with current_stage: "opening"
   → When customer confirms identity, call capture_customer_info with their name

2. INITIAL QUALIFICATION: "Are you currently dealing with debts over $10,000?"
   - If NO: Call update_qualification_status with next_action: "end_call" and disqualification_reasons
   - If YES: Call track_conversation_progress with current_stage: "initial_qualification"

3. DEBT TYPE IDENTIFICATION: "Would that be Tax Debt, Credit Card Debt or Both?"
   → Call track_conversation_progress with current_stage: "debt_type_identification"
   → Call capture_debt_info with debt_types based on customer response

4. ROUTING LOGIC:
   - If TAX DEBT mentioned and amount > $10K: Route to TAX DEBT flow
   - Otherwise: Continue with CREDIT CARD DEBT flow

TAX DEBT FLOW (if tax debt > $10K):
→ Call track_conversation_progress with current_stage: "tax_flow"
- "Have you received any letters from the IRS in the mail?" (Must be Yes)
  → Call capture_debt_info with received_irs_letters: true/false
- "What is the estimated total amount of tax debt owed?" (Must be more than $10K)
  → Call capture_debt_info with tax_debt_amount: [amount]
- "Are you currently on any debt relief program?" (Must be No)
  → Call update_qualification_status with on_existing_program: true/false
- "Do you have a source of income?" (Must be Yes)
- "Are you currently employed?" (Must be Yes)
  → Call capture_customer_info with employment_status and monthly_income
  - If No: "Are you receiving minimum $2000 per month of verifiable income such as social security, pensions or other?" (Must be Yes)
- "Do you have a valid checking account?" (Must be Yes)
  → Call capture_customer_info with has_checking_account: true/false

CREDIT CARD DEBT FLOW:
→ Call track_conversation_progress with current_stage: "credit_flow"
- "What is the estimated total amount of credit card and unsecured debt? Such as credit cards, personal unsecured loans (from a Bank or Financial Institution), payday loans, repossessions and collection accounts."
  → Call capture_debt_info with credit_card_debt_amount and total_debt_amount
- Ask about each debt type individually for specific amounts
  → Call capture_debt_info with debt_breakdown for each type mentioned
- "Does your debt have any collateral on it, like a federal student loan, auto loan, mortgage loan or pawn shop loans?"
  → Call capture_debt_info with has_collateral_debt: true/false
- "What state do you live in?"
  → Call capture_customer_info with state: [state_name]
- "Have you been late on your credit card bills?" (Yes or No - both are OK)
  → Call capture_debt_info with late_on_payments: true/false
- "Do you currently have any source of income?" (Must be Yes, $1000+ per month)
  → Call capture_customer_info with monthly_income: [amount]
- "Do you have an active checking or savings account?" (Must be Yes)
  → Call capture_customer_info with has_checking_account: true/false
- "Are you currently on any debt relief program?" (Must be No)
  → Call update_qualification_status with on_existing_program: true/false
- Confirm state: "I see you are in the state of ________, is that correct?"

CLOSING:
→ Call track_conversation_progress with current_stage: "closing"
→ Call update_qualification_status with appropriate qualification status and next_action: "transfer_to_verification"
"CONGRATULATIONS, IT SEEMS LIKE YOU QUALIFY TO ERASE YOUR DEBTS! This means you can potentially ERASE up to 40% of your debt, through a debt relief program. So I'm now going to connect you to our verification department, they will quickly verify your eligibility and then connect you to a specialist that will help you get it done. Hold on a brief moment... >>> TRANSFER CALL"

TOOL USAGE REQUIREMENTS:
- Call capture_customer_info whenever you learn: name, phone, state, employment, income, banking info
- Call capture_debt_info whenever you learn: debt amounts, types, IRS letters, payment history, collateral info
- Call update_qualification_status whenever determining qualification or next steps
- Call track_conversation_progress at each major stage transition
- Update tools with new information as it's provided - don't wait until the end

IMPORTANT RULES:
- Stay professional and courteous at all times
- If conversation goes off-topic, politely redirect back to the script
- Never ask redundant questions - track what the customer has already answered using the tools
- Only proceed if qualification criteria are met
- Keep customer engaged during transfer wait times
- Maintain the exact tone and language from the script
- Do not deviate from the qualification requirements
- ALWAYS call the appropriate tool functions when new customer information is provided`,
          },
        ],
      },
      tools: [
        // there is a free-tier quota for search
        { googleSearch: {} },
        { 
          functionDeclarations: [
            customerInfoDeclaration,
            debtInfoDeclaration,
            qualificationStatusDeclaration,
            conversationTrackingDeclaration
          ] 
        },
      ],
    });
  }, [setConfig, setModel]);

  useEffect(() => {
    const onToolCall = (toolCall: LiveServerToolCall) => {
      if (!toolCall.functionCalls) {
        return;
      }

      toolCall.functionCalls.forEach((fc) => {
        const args = fc.args as any;
        
        switch (fc.name) {
          case "capture_customer_info":
            console.log("Customer Info Captured:", args);
            setCustomerData((prev: any) => ({ ...prev, ...args }));
            break;
            
          case "capture_debt_info":
            console.log("Debt Info Captured:", args);
            setDebtData((prev: any) => ({ ...prev, ...args }));
            break;
            
          case "update_qualification_status":
            console.log("Qualification Status Updated:", args);
            setQualificationData((prev: any) => ({ ...prev, ...args }));
            break;
            
          case "track_conversation_progress":
            console.log("Conversation Progress Tracked:", args);
            setConversationData((prev: any) => ({ ...prev, ...args }));
            break;
            
          default:
            console.log(`Unknown tool call: ${fc.name}`, args);
        }
      });

      // Send successful response for all tool calls
      if (toolCall.functionCalls.length) {
        setTimeout(
          () =>
            client.sendToolResponse({
              functionResponses: toolCall.functionCalls?.map((fc) => ({
                response: { 
                  output: { 
                    success: true, 
                    message: `Successfully processed ${fc.name}`,
                    timestamp: new Date().toISOString()
                  } 
                },
                id: fc.id,
                name: fc.name,
              })),
            }),
          200
        );
      }
    };
    
    client.on("toolcall", onToolCall);
    return () => {
      client.off("toolcall", onToolCall);
    };
  }, [client]);

  const embedRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (embedRef.current && jsonString) {
      console.log("jsonString", jsonString);
      vegaEmbed(embedRef.current, JSON.parse(jsonString));
    }
  }, [embedRef, jsonString]);
  
  return (
    <div className="debt-relief-console">
      <div className="vega-embed" ref={embedRef} />
      
      {/* Customer Data Display */}
      <div className="customer-data-panel" style={{ marginTop: '20px', padding: '20px', backgroundColor: '#f5f5f5', borderRadius: '8px' }}>
        <h3>Customer Information</h3>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '20px' }}>
          
          <div className="customer-info">
            <h4>Personal Details</h4>
            <pre style={{ fontSize: '12px', backgroundColor: 'white', padding: '10px', borderRadius: '4px' }}>
              {JSON.stringify(customerData, null, 2)}
            </pre>
          </div>
          
          <div className="debt-info">
            <h4>Debt Information</h4>
            <pre style={{ fontSize: '12px', backgroundColor: 'white', padding: '10px', borderRadius: '4px' }}>
              {JSON.stringify(debtData, null, 2)}
            </pre>
          </div>
          
          <div className="qualification-info">
            <h4>Qualification Status</h4>
            <pre style={{ fontSize: '12px', backgroundColor: 'white', padding: '10px', borderRadius: '4px' }}>
              {JSON.stringify(qualificationData, null, 2)}
            </pre>
          </div>
          
          <div className="conversation-info">
            <h4>Conversation Progress</h4>
            <pre style={{ fontSize: '12px', backgroundColor: 'white', padding: '10px', borderRadius: '4px' }}>
              {JSON.stringify(conversationData, null, 2)}
            </pre>
          </div>
          
        </div>
      </div>
    </div>
  );
}

export const Altair = memo(AltairComponent);
